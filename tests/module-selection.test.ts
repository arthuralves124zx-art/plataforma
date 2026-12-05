import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/db";
import {
  getModuleAvailability,
  selectModuleReviewQuestions,
} from "../src/lib/questions/generation/module-selection";

const suffix = Date.now().toString(36);

let userId = "";
let subjectId = "";
let moduleId = "";
let topicA = "";
let topicB = "";

const alternatives = JSON.stringify([
  { key: "A", text: "Alternativa correta" },
  { key: "B", text: "Alternativa errada 1" },
  { key: "C", text: "Alternativa errada 2" },
  { key: "D", text: "Alternativa errada 3" },
  { key: "E", text: "Alternativa errada 4" },
]);

let sequence = 0;
async function createQuestion(input: {
  topicId: string | null;
  difficulty: "facil" | "medio" | "dificil";
  qualityScore: number;
  statement: string;
}) {
  sequence += 1;
  return prisma.question.create({
    data: {
      subjectId,
      moduleId,
      topicId: input.topicId,
      statement: input.statement,
      alternatives,
      correctOption: "A",
      explanation: "Explicação suficientemente longa para a questão de teste.",
      difficulty: input.difficulty,
      qualityScore: input.qualityScore,
      sourceHash: `selection-${suffix}-${sequence}`,
      status: "approved",
      origin: "lesson",
    },
  });
}

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email: `selection-${suffix}@test.local`, name: "Aluno Seleção", passwordHash: "x" },
  });
  userId = user.id;

  const subject = await prisma.subject.create({
    data: { name: `Matemática ${suffix}`, slug: `matematica-${suffix}` },
  });
  subjectId = subject.id;

  const module = await prisma.module.create({
    data: { subjectId, name: `Funções ${suffix}`, slug: `funcoes-${suffix}` },
  });
  moduleId = module.id;

  const a = await prisma.questionTopic.create({ data: { subjectId, name: "Função afim", slug: `afim-${suffix}` } });
  const b = await prisma.questionTopic.create({ data: { subjectId, name: "Função quadrática", slug: `quadratica-${suffix}` } });
  topicA = a.id;
  topicB = b.id;

  await createQuestion({ topicId: topicA, difficulty: "medio", qualityScore: 80, statement: "Qual é o coeficiente angular da reta descrita pela função afim do enunciado?" });
  await createQuestion({ topicId: topicA, difficulty: "dificil", qualityScore: 90, statement: "Determine o ponto de interseção entre duas funções afins com coeficientes distintos." });
  await createQuestion({ topicId: topicB, difficulty: "medio", qualityScore: 70, statement: "Calcule as raízes da função quadrática apresentada no problema." });
  await createQuestion({ topicId: topicB, difficulty: "dificil", qualityScore: 60, statement: "Analise o discriminante e classifique as raízes da equação quadrática." });
  await createQuestion({ topicId: topicA, difficulty: "facil", qualityScore: 99, statement: "Questão fácil que não deve entrar no fechamento de módulo em nenhuma hipótese." });

  // Aluno errou uma questão de função afim: esse assunto deve ganhar prioridade.
  const weak = await createQuestion({
    topicId: topicA,
    difficulty: "medio",
    qualityScore: 50,
    statement: "Uma questão de função afim que o aluno errou anteriormente e precisa revisar.",
  });
  await prisma.questionProgress.create({
    data: { userId, questionId: weak.id, attemptCount: 1, correct: false, lastSelected: "B" },
  });
});

afterAll(async () => {
  await prisma.questionProgress.deleteMany({ where: { userId } });
  await prisma.question.deleteMany({ where: { moduleId } });
  await prisma.questionTopic.deleteMany({ where: { subjectId } });
  await prisma.module.deleteMany({ where: { id: moduleId } });
  await prisma.subject.deleteMany({ where: { id: subjectId } });
  await prisma.user.deleteMany({ where: { id: userId } });
});

describe("Seleção de fechamento de módulo", () => {
  it("calcula a disponibilidade por dificuldade e assunto", async () => {
    const availability = await getModuleAvailability(moduleId);
    expect(availability.total).toBe(5);
    expect(availability.byDifficulty.medio).toBe(3);
    expect(availability.byDifficulty.dificil).toBe(2);
    expect(availability.byTopic.length).toBe(2);
  });

  it("nunca seleciona questões fáceis", async () => {
    const { selected } = await selectModuleReviewQuestions({ moduleId, userId, count: 4 });
    expect(selected.length).toBe(4);
    expect(selected.every((question) => question.difficulty === "medio" || question.difficulty === "dificil")).toBe(true);
    expect(new Set(selected.map((question) => question.id)).size).toBe(selected.length);
  });

  it("equilibra médio e difícil e cobre os assuntos", async () => {
    const { selected } = await selectModuleReviewQuestions({ moduleId, userId, count: 4 });
    const difficulties = selected.map((question) => question.difficulty);
    expect(difficulties.filter((difficulty) => difficulty === "medio").length).toBeGreaterThanOrEqual(1);
    expect(difficulties.filter((difficulty) => difficulty === "dificil").length).toBeGreaterThanOrEqual(1);
    expect(new Set(selected.map((question) => question.topicId)).size).toBe(2);
  });

  it("prioriza assuntos em que o aluno errou", async () => {
    const { selected } = await selectModuleReviewQuestions({ moduleId, userId, count: 3 });
    expect(selected.some((question) => question.topicId === topicA)).toBe(true);
  });

  it("não completa com fáceis quando faltam questões", async () => {
    const { selected, availability } = await selectModuleReviewQuestions({ moduleId, userId, count: 20 });
    expect(availability.total).toBe(5);
    expect(selected.length).toBe(5);
    expect(selected.every((question) => ["medio", "dificil"].includes(question.difficulty))).toBe(true);
  });

  it("pode ser montado sem chamar a IA", async () => {
    // A função é puramente local; este teste documenta que nenhuma chave é exigida.
    const previous = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "";
    try {
      const { selected } = await selectModuleReviewQuestions({ moduleId, userId, count: 2 });
      expect(selected).toHaveLength(2);
    } finally {
      process.env.GEMINI_API_KEY = previous;
    }
  });
});
