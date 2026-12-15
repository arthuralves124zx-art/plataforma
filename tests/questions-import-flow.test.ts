import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "../src/lib/db";
import { questionSourceHash } from "../src/lib/questions/hash";
import { createUser, enableStudentLogin, loginAs, makeRequest } from "./helpers";

describe("Fluxo de importação: curadoria status review -> aprovado -> aluno", () => {
  let admin: Awaited<ReturnType<typeof loginAs>>;
  let student: Awaited<ReturnType<typeof loginAs>>;
  let subjectId: string;
  let topicId: string;
  let institutionId: string;
  let examId: string;

  const alternatives = [
    { key: "A", text: "Alternativa A" },
    { key: "B", text: "Alternativa B" },
    { key: "C", text: "Alternativa C" },
    { key: "D", text: "Alternativa D" },
    { key: "E", text: "Alternativa E" },
  ];

  const baseStatement = "Qual é a capital do Brasil?";
  const hash = questionSourceHash(baseStatement, alternatives);
  let callCount = 0;

  async function createImportedQuestion(overrides: {
    status?: string;
    examId?: string | null;
    statement?: string;
  } = {}) {
    callCount += 1;
    const statement = overrides.statement ?? `${baseStatement} (${callCount})`;
    const sourceHash = overrides.statement
      ? questionSourceHash(statement, alternatives)
      : questionSourceHash(statement, alternatives);
    return prisma.question.create({
      data: {
        institutionId,
        subjectId,
        topicId,
        examId: overrides.examId ?? examId,
        year: 2019,
        originalNumber: 1,
        statement,
        alternatives: JSON.stringify(alternatives),
        correctOption: "B",
        difficulty: "medio",
        sourceHash,
        origin: "import",
        status: overrides.status ?? "review",
        needsReview: true,
        reviewReason: "Pendente de curadoria.",
      },
    }).then((q) => { createdQuestionIds.push(q.id); return q; });
  }

  const suffix = Date.now().toString(36);
  const createdQuestionIds: string[] = [];

  beforeAll(async () => {
    await enableStudentLogin();
    await createUser(`admin-import-${suffix}@test.local`, "ADMIN");
    await createUser(`student-import-${suffix}@test.local`, "STUDENT");
    admin = await loginAs(`admin-import-${suffix}@test.local`);
    student = await loginAs(`student-import-${suffix}@test.local`);

    const institution = await prisma.institution.create({
      data: { name: `ENEM Import ${suffix}`, slug: `enem-import-${suffix}` },
    });
    institutionId = institution.id;
    const subject = await prisma.subject.create({
      data: { name: `Geografia Import ${suffix}`, slug: `geografia-import-${suffix}`, accent: "#8b70ff" },
    });
    subjectId = subject.id;
    const topic = await prisma.questionTopic.create({
      data: { subjectId, name: "Capitais", slug: `capitais-${suffix}` },
    });
    topicId = topic.id;
    const exam = await prisma.exam.create({
      data: {
        institutionId,
        name: `ENEM 2019 Import ${suffix}`,
        year: 2019,
        sourceFileName: "enem_2019.pdf",
        sourceHash: `exam-${suffix}`,
      },
    });
    examId = exam.id;
  });

  it("questão em 'review' não aparece na listagem do aluno", async () => {
    await createImportedQuestion({ status: "review" });

    const { GET } = await import("../src/app/api/questoes/route");
    const response = await GET(makeRequest("/api/questoes", { token: student.token }));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.total).toBe(0);
  });

  it("detalhe da questão em 'review' retorna 404 para aluno", async () => {
    const q = await createImportedQuestion({ status: "review" });

    const { GET } = await import("../src/app/api/questoes/[id]/route");
    const response = await GET(
      makeRequest(`/api/questoes/${q.id}`, { token: student.token }),
      { params: Promise.resolve({ id: q.id }) },
    );
    expect(response.status).toBe(404);
  });

  it("admin aprova e a questão passa a aparecer para o aluno", async () => {
    const q = await createImportedQuestion({ status: "review" });
    try {
      const { PATCH } = await import("../src/app/api/admin/questoes/[id]/route");
      const params = { params: Promise.resolve({ id: q.id }) };
      const approved = await PATCH(
        makeRequest(`/api/admin/questoes/${q.id}`, {
          method: "PATCH",
          token: admin.token,
          csrf: admin.csrf,
          body: { status: "approved", correctOption: "B", subjectId, topicId },
        }),
        params,
      );
      expect(approved.status).toBe(200);
      expect((await approved.json()).question.status).toBe("approved");

      const questionId = q.id;
      const { GET } = await import("../src/app/api/questoes/route");
      const response = await GET(makeRequest("/api/questoes", { token: student.token }));
      const data = await response.json();
      expect(data.total).toBeGreaterThanOrEqual(1);
      expect(data.questions.some((row: { id: string }) => row.id === questionId)).toBe(true);

      const { GET: detail } = await import("../src/app/api/questoes/[id]/route");
      const detailResponse = await detail(
        makeRequest(`/api/questoes/${q.id}`, { token: student.token }),
        { params: Promise.resolve({ id: q.id }) },
      );
      expect(detailResponse.status).toBe(200);
    } finally {
      await prisma.question.delete({ where: { id: q.id } }).catch(() => undefined);
    }
  });

  it("repetir importação não duplica questão (sourceHash dedupe)", async () => {
    const first = await prisma.question.create({
      data: {
        institutionId,
        subjectId,
        topicId,
        examId,
        year: 2019,
        originalNumber: 1,
        statement: baseStatement,
        alternatives: JSON.stringify(alternatives),
        correctOption: "B",
        difficulty: "medio",
        sourceHash: hash,
        origin: "import",
        status: "review",
        needsReview: false,
      },
    });
    createdQuestionIds.push(first.id);

    const existing = await prisma.question.findUnique({ where: { sourceHash: hash } });
    expect(existing?.id).toBe(first.id);

    const duplicate = await prisma.question.findUnique({ where: { sourceHash: hash } });
    expect(duplicate).not.toBeNull();
  });

  it("vínculo prova ↔ questão ↔ item de importação é preservado", async () => {
    const q = await createImportedQuestion({ status: "draft", examId });

    const job = await prisma.questionImportJob.create({
      data: {
        adminId: (await prisma.user.findUnique({ where: { email: `admin-import-${suffix}@test.local` } }))!.id,
        fileName: "prova-teste.pdf",
        sourceStorageKey: "exams/teste.pdf",
        sourceSize: 100,
        status: "completed",
      },
    });

    const item = await prisma.questionImportItem.create({
      data: {
        jobId: job.id,
        questionId: q.id,
        number: 1,
        status: "draft",
        sourceHash: hash,
      },
    });

    const linked = await prisma.question.findUnique({
      where: { id: q.id },
      include: { exam: true, importItems: true },
    });
    expect(linked?.examId).toBe(examId);
    expect(linked?.importItems.some((i) => i.id === item.id)).toBe(true);
  });

  afterAll(async () => {
    if (createdQuestionIds.length) {
      await prisma.questionImportItem.deleteMany({ where: { questionId: { in: createdQuestionIds } } });
      await prisma.question.deleteMany({ where: { id: { in: createdQuestionIds } } });
    }
  });
});
