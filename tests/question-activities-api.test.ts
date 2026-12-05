import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/db";
import { createUser, enableStudentLogin, loginAs, makeRequest } from "./helpers";

const suffix = Date.now().toString(36);

let studentA: Awaited<ReturnType<typeof loginAs>>;
let studentB: Awaited<ReturnType<typeof loginAs>>;
let studentAId = "";
let subjectId = "";
let topicId = "";
let activityId = "";

const alternatives = JSON.stringify([
  { key: "A", text: "Alternativa A" },
  { key: "B", text: "Alternativa B" },
  { key: "C", text: "Alternativa C" },
  { key: "D", text: "Alternativa D" },
  { key: "E", text: "Alternativa E" },
]);

beforeAll(async () => {
  await enableStudentLogin();
  const emailA = `atividade-a-${suffix}@test.local`;
  const emailB = `atividade-b-${suffix}@test.local`;
  const userA = await createUser(emailA, "STUDENT");
  studentAId = userA.id;
  await createUser(emailB, "STUDENT");
  studentA = await loginAs(emailA);
  studentB = await loginAs(emailB);

  const subject = await prisma.subject.create({
    data: { name: `História Atividade ${suffix}`, slug: `historia-atividade-${suffix}`, accent: "#fbbf24" },
  });
  subjectId = subject.id;
  const topic = await prisma.questionTopic.create({
    data: { subjectId, name: "República", slug: `republica-${suffix}`, sortOrder: 1 },
  });
  topicId = topic.id;

  const activity = await prisma.questionActivity.create({
    data: {
      userId: studentAId,
      subjectId,
      topicId,
      difficulty: "medio",
      status: "ready",
      provider: "gemini",
      model: "modelo-de-teste",
      items: {
        create: [
          {
            position: 1,
            statement: "Primeira questão de teste da atividade gerada por IA.",
            alternatives,
            correctOption: "A",
            explanation: "A alternativa A é correta neste teste.",
            reasoning: "Raciocínio da primeira questão de teste.",
            topicName: "República",
          },
          {
            position: 2,
            statement: "Segunda questão de teste da atividade gerada por IA.",
            alternatives,
            correctOption: "B",
            explanation: "A alternativa B é correta neste teste.",
            reasoning: "Raciocínio da segunda questão de teste.",
            topicName: "República",
          },
        ],
      },
    },
  });
  activityId = activity.id;
});

describe("Atividades geradas - autenticação e listagem", () => {
  it("rejeita a listagem sem sessão", async () => {
    const { GET } = await import("../src/app/api/questoes/atividades/route");
    const response = await GET(makeRequest("/api/questoes/atividades"));
    expect(response.status).toBe(401);
  });

  it("lista as atividades do aluno", async () => {
    const { GET } = await import("../src/app/api/questoes/atividades/route");
    const response = await GET(makeRequest("/api/questoes/atividades", { token: studentA.token }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(typeof body.enabled).toBe("boolean");
    expect(body.activities.some((activity: { id: string }) => activity.id === activityId)).toBe(true);
    const summary = body.activities.find((activity: { id: string }) => activity.id === activityId);
    expect(summary.questionCount).toBe(2);
  });

  it("rejeita a geração sem sessão", async () => {
    const { POST } = await import("../src/app/api/questoes/atividades/route");
    const response = await POST(
      makeRequest("/api/questoes/atividades", {
        method: "POST",
        body: { subjectId, difficulty: "medio", count: 5 },
      }),
    );
    // Rotas POST validam CSRF antes da sessão (convenção do projeto).
    expect(response.status).toBe(403);
  });

  it("responde 404 quando a geração por IA está desligada", async () => {
    const { POST } = await import("../src/app/api/questoes/atividades/route");
    const response = await POST(
      makeRequest("/api/questoes/atividades", {
        method: "POST",
        body: { subjectId, difficulty: "medio", count: 5 },
        token: studentA.token,
        csrf: studentA.csrf,
      }),
    );
    expect(response.status).toBe(404);
  });
});

describe("Atividades geradas - detalhe e isolamento", () => {
  it("devolve o detalhe sem gabarito antes de finalizar", async () => {
    const { GET } = await import("../src/app/api/questoes/atividades/[id]/route");
    const response = await GET(makeRequest(`/api/questoes/atividades/${activityId}`, { token: studentA.token }), {
      params: Promise.resolve({ id: activityId }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.activity.status).toBe("ready");
    expect(body.activity.items).toHaveLength(2);
    expect(body.activity.items[0].correctOption).toBeUndefined();
    expect(body.activity.items[0].explanation).toBeUndefined();
    expect(body.activity.items[0].reasoning).toBeUndefined();
    expect(body.activity.weakTopics).toEqual([]);
  });

  it("não vaza atividade de outro aluno", async () => {
    const { GET } = await import("../src/app/api/questoes/atividades/[id]/route");
    const response = await GET(makeRequest(`/api/questoes/atividades/${activityId}`, { token: studentB.token }), {
      params: Promise.resolve({ id: activityId }),
    });
    expect(response.status).toBe(404);
  });
});

describe("Atividades geradas - respostas e resultado", () => {
  it("salva resposta sem revelar se acertou", async () => {
    const { POST } = await import("../src/app/api/questoes/atividades/[id]/resposta/route");
    const response = await POST(
      makeRequest(`/api/questoes/atividades/${activityId}/resposta`, {
        method: "POST",
        body: { position: 1, selectedOption: "A" },
        token: studentA.token,
        csrf: studentA.csrf,
      }),
      { params: Promise.resolve({ id: activityId }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.answeredCount).toBe(1);
    expect(body.correct).toBeUndefined();
  });

  it("rejeita alternativa e posição inválidas", async () => {
    const { POST } = await import("../src/app/api/questoes/atividades/[id]/resposta/route");
    const invalidOption = await POST(
      makeRequest(`/api/questoes/atividades/${activityId}/resposta`, {
        method: "POST",
        body: { position: 1, selectedOption: "Z" },
        token: studentA.token,
        csrf: studentA.csrf,
      }),
      { params: Promise.resolve({ id: activityId }) },
    );
    expect(invalidOption.status).toBe(400);

    const invalidPosition = await POST(
      makeRequest(`/api/questoes/atividades/${activityId}/resposta`, {
        method: "POST",
        body: { position: 99, selectedOption: "A" },
        token: studentA.token,
        csrf: studentA.csrf,
      }),
      { params: Promise.resolve({ id: activityId }) },
    );
    expect(invalidPosition.status).toBe(400);
  });

  it("finaliza, calcula o resultado e revela gabarito/explicações", async () => {
    const answerRoute = await import("../src/app/api/questoes/atividades/[id]/resposta/route");
    await answerRoute.POST(
      makeRequest(`/api/questoes/atividades/${activityId}/resposta`, {
        method: "POST",
        body: { position: 2, selectedOption: "C" },
        token: studentA.token,
        csrf: studentA.csrf,
      }),
      { params: Promise.resolve({ id: activityId }) },
    );

    const { POST } = await import("../src/app/api/questoes/atividades/[id]/finalizar/route");
    const response = await POST(
      makeRequest(`/api/questoes/atividades/${activityId}/finalizar`, {
        method: "POST",
        body: {},
        token: studentA.token,
        csrf: studentA.csrf,
      }),
      { params: Promise.resolve({ id: activityId }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.activity.status).toBe("completed");
    expect(body.activity.answeredCount).toBe(2);
    expect(body.activity.correctCount).toBe(1);
    expect(body.activity.scorePercent).toBe(50);
    expect(body.activity.items[0].correctOption).toBe("A");
    expect(body.activity.items[0].explanation).toContain("alternativa A");
    expect(body.activity.items[1].correct).toBe(false);
    expect(body.activity.weakTopics.length).toBeGreaterThan(0);
    expect(body.activity.weakTopics[0].topic).toBe("República");
  });

  it("não aceita resposta depois de finalizada", async () => {
    const { POST } = await import("../src/app/api/questoes/atividades/[id]/resposta/route");
    const response = await POST(
      makeRequest(`/api/questoes/atividades/${activityId}/resposta`, {
        method: "POST",
        body: { position: 1, selectedOption: "B" },
        token: studentA.token,
        csrf: studentA.csrf,
      }),
      { params: Promise.resolve({ id: activityId }) },
    );
    expect(response.status).toBe(409);
  });

  it("finalizar novamente é idempotente", async () => {
    const { POST } = await import("../src/app/api/questoes/atividades/[id]/finalizar/route");
    const response = await POST(
      makeRequest(`/api/questoes/atividades/${activityId}/finalizar`, {
        method: "POST",
        body: {},
        token: studentA.token,
        csrf: studentA.csrf,
      }),
      { params: Promise.resolve({ id: activityId }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.activity.status).toBe("completed");
    expect(body.activity.scorePercent).toBe(50);
  });

  it("não permite finalizar atividade de outro aluno", async () => {
    const { POST } = await import("../src/app/api/questoes/atividades/[id]/finalizar/route");
    const response = await POST(
      makeRequest(`/api/questoes/atividades/${activityId}/finalizar`, {
        method: "POST",
        body: {},
        token: studentB.token,
        csrf: studentB.csrf,
      }),
      { params: Promise.resolve({ id: activityId }) },
    );
    expect(response.status).toBe(404);
  });
});

describe("Atividades geradas - passo a passo sob demanda", () => {
  it("rejeita o pedido sem sessão", async () => {
    const { POST } = await import("../src/app/api/questoes/atividades/[id]/raciocinio/route");
    const response = await POST(
      makeRequest(`/api/questoes/atividades/${activityId}/raciocinio`, {
        method: "POST",
        body: { position: 1 },
      }),
      { params: Promise.resolve({ id: activityId }) },
    );
    // Rotas POST validam CSRF antes da sessão (convenção do projeto).
    expect(response.status).toBe(403);
  });

  it("responde 404 quando a IA está desligada", async () => {
    const { POST } = await import("../src/app/api/questoes/atividades/[id]/raciocinio/route");
    const response = await POST(
      makeRequest(`/api/questoes/atividades/${activityId}/raciocinio`, {
        method: "POST",
        body: { position: 1 },
        token: studentA.token,
        csrf: studentA.csrf,
      }),
      { params: Promise.resolve({ id: activityId }) },
    );
    expect(response.status).toBe(404);
  });
});
