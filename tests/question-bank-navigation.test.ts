import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/db";
import {
  DIFFICULTY_RANK,
  compareQuestionKeys,
  parseQuestionOrigin,
  parseQuestionSort,
} from "../src/lib/questions/student-query";
import { createUser, enableStudentLogin, loginAs, makeRequest } from "./helpers";

const suffix = Date.now().toString(36);

let student: Awaited<ReturnType<typeof loginAs>>;
let subjectId = "";
let userEmail = "";
const questionIds: string[] = [];

type QuestionRow = { id: string; difficulty: string; origin: string; year: number | null };

const alternatives = JSON.stringify([
  { key: "A", text: "Alternativa A" },
  { key: "B", text: "Alternativa B" },
  { key: "C", text: "Alternativa C" },
  { key: "D", text: "Alternativa D" },
  { key: "E", text: "Alternativa E" },
]);

let sequence = 0;
async function createQuestion(input: {
  difficulty: "facil" | "medio" | "dificil";
  year: number;
  origin: string;
}): Promise<string> {
  sequence += 1;
  const question = await prisma.question.create({
    data: {
      subjectId,
      statement: `Questão ${sequence} do teste de navegação do banco, com enunciado suficientemente longo para a busca.`,
      alternatives,
      correctOption: "A",
      explanation: "A alternativa A está correta para este teste de ordenação.",
      difficulty: input.difficulty,
      origin: input.origin,
      year: input.year,
      sourceHash: `nav-bank-${suffix}-${sequence}`,
      status: "approved",
    },
  });
  questionIds.push(question.id);
  return question.id;
}

async function listQuestions(query: string) {
  const { GET } = await import("../src/app/api/questoes/route");
  const response = await GET(makeRequest(`/api/questoes?${query}`, { token: student.token }));
  expect(response.status).toBe(200);
  return (await response.json()) as { total: number; questions: QuestionRow[] };
}

async function nextQuestion(query: string) {
  const { GET } = await import("../src/app/api/questoes/proxima/route");
  const response = await GET(makeRequest(`/api/questoes/proxima?${query}`, { token: student.token }));
  expect(response.status).toBe(200);
  return (await response.json()) as { nextId: string | null; position: number | null; total: number };
}

beforeAll(async () => {
  await enableStudentLogin();
  userEmail = `banco-nav-${suffix}@test.local`;
  await createUser(userEmail, "STUDENT");
  student = await loginAs(userEmail);

  const subject = await prisma.subject.create({
    data: { name: `Matéria Navegação ${suffix}`, slug: `materia-nav-${suffix}` },
  });
  subjectId = subject.id;
});

afterAll(async () => {
  if (questionIds.length) {
    await prisma.question.deleteMany({ where: { id: { in: questionIds } } });
  }
  if (subjectId) await prisma.subject.delete({ where: { id: subjectId } }).catch(() => undefined);
  if (userEmail) await prisma.user.deleteMany({ where: { email: userEmail } });
});

describe("escala semântica de dificuldade", () => {
  it("ordena fácil → médio → difícil sem depender do alfabeto", () => {
    expect(DIFFICULTY_RANK.facil).toBeLessThan(DIFFICULTY_RANK.medio);
    expect(DIFFICULTY_RANK.medio).toBeLessThan(DIFFICULTY_RANK.dificil);

    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    const keys = [
      { id: "facil", difficulty: "facil", year: 2020, createdAt },
      { id: "dificil", difficulty: "dificil", year: 2021, createdAt },
      { id: "medio", difficulty: "medio", year: 2022, createdAt },
    ];

    expect([...keys].sort((a, b) => compareQuestionKeys(a, b, "dificuldade_asc")).map((key) => key.id)).toEqual([
      "facil",
      "medio",
      "dificil",
    ]);
    expect([...keys].sort((a, b) => compareQuestionKeys(a, b, "dificuldade_desc")).map((key) => key.id)).toEqual([
      "dificil",
      "medio",
      "facil",
    ]);
  });

  it("normaliza parâmetros desconhecidos", () => {
    expect(parseQuestionSort("dificuldade_asc")).toBe("dificuldade_asc");
    expect(parseQuestionSort("qualquer")).toBe("padrao");
    expect(parseQuestionOrigin("plataforma")).toBe("plataforma");
    expect(parseQuestionOrigin("outra")).toBe("todas");
  });
});

describe("GET /api/questoes", () => {
  let facilId = "";
  let dificilId = "";
  let externalId = "";

  beforeAll(async () => {
    facilId = await createQuestion({ difficulty: "facil", year: 2020, origin: "lesson" });
    await createQuestion({ difficulty: "medio", year: 2022, origin: "module" });
    dificilId = await createQuestion({ difficulty: "dificil", year: 2021, origin: "lesson" });
    externalId = await createQuestion({ difficulty: "medio", year: 2019, origin: "import" });
  });

  it("ordena por dificuldade crescente no backend", async () => {
    const body = await listQuestions(`subjectId=${subjectId}&sort=dificuldade_asc&pageSize=50`);
    expect(body.total).toBe(4);
    expect(body.questions.map((question) => question.difficulty)).toEqual(["facil", "medio", "medio", "dificil"]);
    expect(body.questions[0]?.id).toBe(facilId);
    expect(body.questions.at(-1)?.id).toBe(dificilId);

    const ranks = body.questions.map((question) => DIFFICULTY_RANK[question.difficulty] ?? 1);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it("ordena por dificuldade decrescente no backend", async () => {
    const body = await listQuestions(`subjectId=${subjectId}&sort=dificuldade_desc&pageSize=50`);
    expect(body.questions.map((question) => question.difficulty)).toEqual(["dificil", "medio", "medio", "facil"]);
    expect(body.questions[0]?.id).toBe(dificilId);
    expect(body.questions.at(-1)?.id).toBe(facilId);
  });

  it("mantém a ordenação padrão (ano mais recente primeiro)", async () => {
    const body = await listQuestions(`subjectId=${subjectId}&pageSize=50`);
    expect(body.questions.map((question) => question.year)).toEqual([2022, 2021, 2020, 2019]);
  });

  it("pagina mantendo a ordem por dificuldade", async () => {
    const firstPage = await listQuestions(`subjectId=${subjectId}&sort=dificuldade_asc&pageSize=2&page=1`);
    const secondPage = await listQuestions(`subjectId=${subjectId}&sort=dificuldade_asc&pageSize=2&page=2`);
    expect(firstPage.total).toBe(4);
    expect(firstPage.questions.map((question) => question.difficulty)).toEqual(["facil", "medio"]);
    expect(secondPage.questions.map((question) => question.difficulty)).toEqual(["medio", "dificil"]);
  });

  it("filtra questões externas e da plataforma", async () => {
    const external = await listQuestions(`subjectId=${subjectId}&origem=externa&pageSize=50`);
    expect(external.total).toBe(1);
    expect(external.questions[0]?.id).toBe(externalId);
    expect(external.questions.every((question) => question.origin === "import")).toBe(true);

    const platform = await listQuestions(`subjectId=${subjectId}&origem=plataforma&pageSize=50`);
    expect(platform.total).toBe(3);
    expect(platform.questions.some((question) => question.id === externalId)).toBe(false);
    expect(platform.questions.every((question) => ["lesson", "module", "manual"].includes(question.origin))).toBe(true);
  });

  it("navega para a próxima questão respeitando filtro e ordenação", async () => {
    const asc = await listQuestions(`subjectId=${subjectId}&sort=dificuldade_asc&pageSize=50`);
    const ids = asc.questions.map((question) => question.id);

    const first = await nextQuestion(`id=${ids[0]}&subjectId=${subjectId}&sort=dificuldade_asc`);
    expect(first.nextId).toBe(ids[1]);
    expect(first.position).toBe(1);
    expect(first.total).toBe(4);

    const last = await nextQuestion(`id=${ids.at(-1)}&subjectId=${subjectId}&sort=dificuldade_asc`);
    expect(last.nextId).toBeNull();
    expect(last.position).toBe(4);

    const platform = await listQuestions(`subjectId=${subjectId}&origem=plataforma&sort=dificuldade_asc&pageSize=50`);
    const platformIds = platform.questions.map((question) => question.id);
    const fromExternalFilter = await nextQuestion(
      `id=${platformIds[0]}&subjectId=${subjectId}&origem=plataforma&sort=dificuldade_asc`,
    );
    expect(fromExternalFilter.nextId).toBe(platformIds[1]);

    const withoutContext = await nextQuestion(`subjectId=${subjectId}&sort=dificuldade_asc`);
    expect(withoutContext.nextId).toBe(ids[0]);
    expect(withoutContext.position).toBeNull();
  });
});
