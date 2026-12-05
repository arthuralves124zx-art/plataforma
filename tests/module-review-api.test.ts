import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/db";
import { createUser, enableStudentLogin, loginAs, makeRequest } from "./helpers";

const suffix = Date.now().toString(36);

let student: Awaited<ReturnType<typeof loginAs>>;
let userId = "";
let subjectId = "";
let moduleId = "";
let topicId = "";
const questionIds: string[] = [];

const alternatives = JSON.stringify([
  { key: "A", text: "Alternativa A" },
  { key: "B", text: "Alternativa B" },
  { key: "C", text: "Alternativa C" },
  { key: "D", text: "Alternativa D" },
  { key: "E", text: "Alternativa E" },
]);

let sequence = 0;
async function createQuestion(difficulty: "facil" | "medio" | "dificil") {
  sequence += 1;
  const question = await prisma.question.create({
    data: {
      subjectId,
      moduleId,
      topicId,
      statement: `Questão ${sequence} de fechamento de módulo, com enunciado longo o suficiente para o teste de API.`,
      alternatives,
      correctOption: "A",
      explanation: "A alternativa A está correta porque aplica o conceito da aula.",
      difficulty,
      qualityScore: 80 - sequence,
      sourceHash: `module-api-${suffix}-${sequence}`,
      status: "approved",
      origin: "lesson",
    },
  });
  questionIds.push(question.id);
  return question;
}

beforeAll(async () => {
  await enableStudentLogin();
  const email = `fechamento-${suffix}@test.local`;
  const user = await createUser(email, "STUDENT");
  userId = user.id;
  student = await loginAs(email);

  const subject = await prisma.subject.create({
    data: { name: `Matemática Fechamento ${suffix}`, slug: `matematica-fechamento-${suffix}` },
  });
  subjectId = subject.id;

  const module = await prisma.module.create({
    data: { subjectId, name: `Módulo Fechamento ${suffix}`, slug: `modulo-fechamento-${suffix}` },
  });
  moduleId = module.id;

  const topic = await prisma.questionTopic.create({
    data: { subjectId, name: "Funções", slug: `funcoes-fechamento-${suffix}` },
  });
  topicId = topic.id;

  await createQuestion("medio");
  await createQuestion("dificil");
  await createQuestion("medio");
  await createQuestion("facil");
});

afterAll(async () => {
  await prisma.questionAttempt.deleteMany({ where: { userId } });
  await prisma.questionProgress.deleteMany({ where: { userId } });
  await prisma.questionActivity.deleteMany({ where: { userId } });
  await prisma.question.deleteMany({ where: { moduleId } });
  await prisma.questionTopic.deleteMany({ where: { subjectId } });
  await prisma.module.deleteMany({ where: { id: moduleId } });
  await prisma.subject.deleteMany({ where: { id: subjectId } });
  await prisma.user.deleteMany({ where: { id: userId } });
});

describe("Fechamento de módulo - API", () => {
  it("rejeita a consulta sem sessão", async () => {
    const { GET } = await import("../src/app/api/questoes/fechamento/route");
    const response = await GET(makeRequest(`/api/questoes/fechamento?moduleId=${moduleId}`));
    expect(response.status).toBe(401);
  });

  it("devolve a disponibilidade do módulo", async () => {
    const { GET } = await import("../src/app/api/questoes/fechamento/route");
    const response = await GET(
      makeRequest(`/api/questoes/fechamento?moduleId=${moduleId}`, { token: student.token }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.availability.total).toBe(3);
    expect(body.availability.byDifficulty.medio).toBe(2);
    expect(body.availability.byDifficulty.dificil).toBe(1);
  });

  it("rejeita a criação sem CSRF", async () => {
    const { POST } = await import("../src/app/api/questoes/fechamento/route");
    const response = await POST(
      makeRequest("/api/questoes/fechamento", {
        method: "POST",
        body: { moduleId, count: 2 },
        token: student.token,
      }),
    );
    expect(response.status).toBe(403);
  });

  it("não cria avaliação quando faltam questões", async () => {
    const { POST } = await import("../src/app/api/questoes/fechamento/route");
    const response = await POST(
      makeRequest("/api/questoes/fechamento", {
        method: "POST",
        body: { moduleId, count: 10 },
        token: student.token,
        csrf: student.csrf,
      }),
    );
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.details.availability.total).toBe(3);
  });

  it("monta a avaliação a partir do banco e registra o desempenho ao finalizar", async () => {
    const create = await import("../src/app/api/questoes/fechamento/route");
    const response = await create.POST(
      makeRequest("/api/questoes/fechamento", {
        method: "POST",
        body: { moduleId, count: 3 },
        token: student.token,
        csrf: student.csrf,
      }),
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    const activity = body.activity;
    expect(activity.kind).toBe("module_review");
    expect(activity.title).toContain("Fechamento");
    expect(activity.difficulty).toBe("misto");
    expect(activity.items).toHaveLength(3);

    const answerRoute = await import("../src/app/api/questoes/atividades/[id]/resposta/route");
    for (const item of activity.items) {
      const answerResponse = await answerRoute.POST(
        makeRequest(`/api/questoes/atividades/${activity.id}/resposta`, {
          method: "POST",
          body: { position: item.position, selectedOption: "A" },
          token: student.token,
          csrf: student.csrf,
        }),
        { params: Promise.resolve({ id: activity.id }) },
      );
      expect(answerResponse.status).toBe(200);
    }

    const finishRoute = await import("../src/app/api/questoes/atividades/[id]/finalizar/route");
    const finishResponse = await finishRoute.POST(
      makeRequest(`/api/questoes/atividades/${activity.id}/finalizar`, {
        method: "POST",
        body: {},
        token: student.token,
        csrf: student.csrf,
      }),
      { params: Promise.resolve({ id: activity.id }) },
    );
    expect(finishResponse.status).toBe(200);
    const finished = await finishResponse.json();
    expect(finished.activity.correctCount).toBe(3);
    expect(finished.activity.scorePercent).toBe(100);

    const attempts = await prisma.questionAttempt.count({ where: { userId } });
    expect(attempts).toBe(3);
    const progress = await prisma.questionProgress.findMany({ where: { userId } });
    expect(progress).toHaveLength(3);
    expect(progress.every((row) => row.correct)).toBe(true);
  });

  it("não gera questões extras quando a IA está desligada", async () => {
    const { POST } = await import("../src/app/api/questoes/fechamento/completar/route");
    const response = await POST(
      makeRequest("/api/questoes/fechamento/completar", {
        method: "POST",
        body: { moduleId, count: 1 },
        token: student.token,
        csrf: student.csrf,
      }),
    );
    expect(response.status).toBe(404);
  });
});
