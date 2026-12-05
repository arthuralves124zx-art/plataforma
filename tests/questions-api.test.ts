import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "../src/lib/db";
import { CSRF_COOKIE, SESSION_COOKIE } from "../src/lib/auth";
import { questionSourceHash } from "../src/lib/questions/hash";
import { createUser, enableStudentLogin, loginAs, makeRequest } from "./helpers";

const suffix = Date.now().toString(36);
let admin: Awaited<ReturnType<typeof loginAs>>;
let studentA: Awaited<ReturnType<typeof loginAs>>;
let studentB: Awaited<ReturnType<typeof loginAs>>;
let subjectId: string;
let topicId: string;
let institutionId: string;
let correctQuestionId: string;
let wrongQuestionId: string;
let draftQuestionId: string;
let deniedDraftId: string;
let studentAId: string;

function formRequest(url: string, form: FormData, token: string, csrf: string) {
  const request = new NextRequest(new URL(url, "http://localhost:3000"), {
    method: "POST",
    headers: { "x-csrf-token": csrf },
    body: form,
  });
  request.cookies.set(SESSION_COOKIE, token);
  request.cookies.set(CSRF_COOKIE, csrf);
  return request;
}

async function createQuestion(input: {
  statement: string;
  alternatives: Array<{ key: string; text: string }>;
  correctOption: string | null;
  status?: string;
}) {
  return prisma.question.create({
    data: {
      institutionId,
      subjectId,
      topicId,
      year: 2019,
      originalNumber: 1,
      statement: input.statement,
      alternatives: JSON.stringify(input.alternatives),
      correctOption: input.correctOption,
      difficulty: "medio",
      sourceHash: questionSourceHash(input.statement, input.alternatives),
      status: input.status ?? "approved",
      needsReview: false,
    },
  });
}

beforeAll(async () => {
  await enableStudentLogin();
  const adminEmail = `admin-q-${suffix}@test.local`;
  const studentAEmail = `student-a-${suffix}@test.local`;
  const studentBEmail = `student-b-${suffix}@test.local`;
  await createUser(adminEmail, "ADMIN");
  const studentARecord = await createUser(studentAEmail, "STUDENT");
  studentAId = studentARecord.id;
  await createUser(studentBEmail, "STUDENT");
  admin = await loginAs(adminEmail);
  studentA = await loginAs(studentAEmail);
  studentB = await loginAs(studentBEmail);

  const institution = await prisma.institution.create({
    data: { name: `ENEM Teste ${suffix}`, slug: `enem-teste-${suffix}` },
  });
  institutionId = institution.id;
  const subject = await prisma.subject.create({
    data: { name: `Física Teste ${suffix}`, slug: `fisica-teste-${suffix}`, accent: "#8b70ff" },
  });
  subjectId = subject.id;
  const topic = await prisma.questionTopic.create({
    data: { subjectId, name: "Cinemática", slug: "cinematica" },
  });
  topicId = topic.id;

  const alternatives = [
    { key: "A", text: "Alternativa A" },
    { key: "B", text: "Alternativa B" },
    { key: "C", text: "Alternativa C" },
    { key: "D", text: "Alternativa D" },
    { key: "E", text: "Alternativa E" },
  ];

  correctQuestionId = (await createQuestion({ statement: `Questão correta ${suffix}`, alternatives, correctOption: "B" })).id;
  wrongQuestionId = (await createQuestion({ statement: `Questão errada ${suffix}`, alternatives, correctOption: "C" })).id;
  draftQuestionId = (await createQuestion({ statement: `Questão rascunho ${suffix}`, alternatives, correctOption: null, status: "draft" })).id;
  deniedDraftId = (await createQuestion({ statement: `Questão sigilosa ${suffix}`, alternatives, correctOption: "A", status: "draft" })).id;
});

describe("Banco de questões — aluno", () => {
  it("lista apenas questões aprovadas e não vaza o gabarito", async () => {
    const { GET } = await import("../src/app/api/questoes/route");
    const response = await GET(makeRequest("/api/questoes", { token: studentA.token }));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.total).toBe(2);
    expect(data.questions.every((question: { id: string }) => question.id !== draftQuestionId)).toBe(true);
    expect(data.questions.every((question: object) => !("correctOption" in question))).toBe(true);
  });

  it("registra resposta, atualiza progresso e evita duplo envio", async () => {
    const { POST } = await import("../src/app/api/questoes/[id]/resposta/route");
    const params = { params: Promise.resolve({ id: correctQuestionId }) };
    const request = () =>
      makeRequest(`/api/questoes/${correctQuestionId}/resposta`, {
        method: "POST",
        token: studentA.token,
        csrf: studentA.csrf,
        body: { selectedOption: "B" },
      });

    const first = await POST(request(), params);
    expect(first.status).toBe(200);
    const firstData = await first.json();
    expect(firstData.correct).toBe(true);
    expect(firstData.correctOption).toBe("B");

    const second = await POST(request(), params);
    const secondData = await second.json();
    expect(secondData.duplicated).toBe(true);

    const attempts = await prisma.questionAttempt.count({ where: { userId: studentAId, questionId: correctQuestionId } });
    expect(attempts).toBe(1);
  });

  it("isola o progresso entre alunos", async () => {
    const { GET } = await import("../src/app/api/questoes/desempenho/route");
    const response = await GET(makeRequest("/api/questoes/desempenho", { token: studentB.token }));
    const data = await response.json();
    expect(data.totals.resolved).toBe(0);
    expect(data.history).toHaveLength(0);
  });

  it("não expõe gabarito antes da resposta", async () => {
    const { GET } = await import("../src/app/api/questoes/[id]/route");
    const response = await GET(makeRequest(`/api/questoes/${wrongQuestionId}`, { token: studentA.token }), {
      params: Promise.resolve({ id: wrongQuestionId }),
    });
    const data = await response.json();
    expect(data.question.answered).toBe(false);
    expect(data.question.correctOption).toBeNull();
  });

  it("alimenta o caderno de erros e o desempenho", async () => {
    const { POST } = await import("../src/app/api/questoes/[id]/resposta/route");
    const answer = await POST(
      makeRequest(`/api/questoes/${wrongQuestionId}/resposta`, {
        method: "POST",
        token: studentA.token,
        csrf: studentA.csrf,
        body: { selectedOption: "A" },
      }),
      { params: Promise.resolve({ id: wrongQuestionId }) },
    );
    expect(answer.status).toBe(200);

    const { GET: list } = await import("../src/app/api/questoes/route");
    const wrong = await list(makeRequest("/api/questoes?resolvidas=sim&resultado=erros", { token: studentA.token }));
    const wrongData = await wrong.json();
    expect(wrongData.questions.map((question: { id: string }) => question.id)).toEqual([wrongQuestionId]);

    const { GET: performance } = await import("../src/app/api/questoes/desempenho/route");
    const stats = await performance(makeRequest("/api/questoes/desempenho", { token: studentA.token }));
    const statsData = await stats.json();
    expect(statsData.totals.resolved).toBe(2);
    expect(statsData.totals.correct).toBe(1);
    expect(statsData.totals.wrong).toBe(1);
    expect(statsData.totals.percent).toBe(50);
  });

  it("mantém favoritos individuais por aluno", async () => {
    const { POST } = await import("../src/app/api/questoes/[id]/favorito/route");
    const params = { params: Promise.resolve({ id: correctQuestionId }) };
    const toggle = await POST(
      makeRequest(`/api/questoes/${correctQuestionId}/favorito`, {
        method: "POST",
        token: studentA.token,
        csrf: studentA.csrf,
      }),
      params,
    );
    expect((await toggle.json()).favorited).toBe(true);

    const { GET: list } = await import("../src/app/api/questoes/route");
    const forA = await list(makeRequest("/api/questoes?favoritas=1", { token: studentA.token }));
    const forB = await list(makeRequest("/api/questoes?favoritas=1", { token: studentB.token }));
    expect((await forA.json()).total).toBe(1);
    expect((await forB.json()).total).toBe(0);
  });
});

describe("Banco de questões — administração", () => {
  it("bloqueia estudante nas rotas administrativas", async () => {
    const { GET } = await import("../src/app/api/admin/questoes/route");
    const response = await GET(makeRequest("/api/admin/questoes", { token: studentA.token }));
    expect(response.status).toBe(403);
  });

  it("exige gabarito e matéria para aprovar", async () => {
    const { PATCH } = await import("../src/app/api/admin/questoes/[id]/route");
    const params = { params: Promise.resolve({ id: draftQuestionId }) };
    const missing = await PATCH(
      makeRequest(`/api/admin/questoes/${draftQuestionId}`, {
        method: "PATCH",
        token: admin.token,
        csrf: admin.csrf,
        body: { status: "approved" },
      }),
      params,
    );
    expect(missing.status).toBe(400);

    const approved = await PATCH(
      makeRequest(`/api/admin/questoes/${draftQuestionId}`, {
        method: "PATCH",
        token: admin.token,
        csrf: admin.csrf,
        body: { status: "approved", correctOption: "A", subjectId },
      }),
      params,
    );
    expect(approved.status).toBe(200);
    expect((await approved.json()).question.status).toBe("approved");
  });

  it("nega imagem de questão não aprovada para alunos", async () => {
    const asset = await prisma.questionAsset.create({
      data: { questionId: deniedDraftId, kind: "image", storageKey: "assets/missing.png", mimeType: "image/png", position: 0 },
    });
    const { GET } = await import("../src/app/api/questoes/assets/[id]/route");
    const response = await GET(
      makeRequest(`/api/questoes/assets/${asset.id}`, { token: studentA.token }),
      { params: Promise.resolve({ id: asset.id }) },
    );
    expect(response.status).toBe(404);
  });

  it("aceita upload de PDF e cria a fila de importação", async () => {
    const { POST } = await import("../src/app/api/admin/questoes/importar/route");
    const form = new FormData();
    form.append("file", new File([Buffer.from("%PDF-1.4\n%%EOF")], "ENEM_2019.pdf", { type: "application/pdf" }));
    const response = await POST(formRequest("/api/admin/questoes/importar", form, admin.token, admin.csrf));
    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.job.status).toBe("queued");
    expect(data.job.fileName).toBe("ENEM_2019.pdf");
    expect(data.job.sourceStorageKey.startsWith("exams/")).toBe(true);
  });

  it("rejeita arquivo que não é PDF", async () => {
    const { POST } = await import("../src/app/api/admin/questoes/importar/route");
    const form = new FormData();
    form.append("file", new File([Buffer.from("não é pdf")], "prova.txt", { type: "text/plain" }));
    const response = await POST(formRequest("/api/admin/questoes/importar", form, admin.token, admin.csrf));
    expect(response.status).toBe(400);
  });
});
