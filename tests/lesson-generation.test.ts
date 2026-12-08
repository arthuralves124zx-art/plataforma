import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/db";
import { generateLessonQuestions, generateModuleQuestions } from "../src/lib/questions/generation/lesson-service";

const suffix = Date.now().toString(36);

let subjectId = "";
let moduleId = "";
let lessonId = "";

function lessonQuestion(index: number, overrides: Record<string, unknown> = {}) {
  return {
    statement: `Questão ${index}: sobre o conteúdo real estudado, com enunciado suficientemente longo para validar a geração.`,
    alternatives: [
      { key: "A", text: "Alternativa correta da questão." },
      { key: "B", text: "Alternativa incorreta plausível 1." },
      { key: "C", text: "Alternativa incorreta plausível 2." },
      { key: "D", text: "Alternativa incorreta plausível 3." },
      { key: "E", text: "Alternativa incorreta plausível 4." },
    ],
    correctOption: "A",
    explanation: "A alternativa A está correta porque aplica corretamente o conceito estudado.",
    resolution: "Passo 1: identificar os dados. Passo 2: aplicar a relação. Passo 3: conferir.",
    topic: "Funções",
    subtopic: "Função afim",
    difficulty: "medio",
    ...overrides,
  };
}

function payload(count: number) {
  return { questions: Array.from({ length: count }, (_, index) => lessonQuestion(index + 1)) };
}

beforeAll(async () => {
  const subject = await prisma.subject.create({
    data: { name: `Física ${suffix}`, slug: `fisica-${suffix}` },
  });
  subjectId = subject.id;

  const module = await prisma.module.create({
    data: { subjectId, name: `Módulo ${suffix}`, slug: `modulo-${suffix}` },
  });
  moduleId = module.id;

  const lesson = await prisma.lesson.create({
    data: { moduleId, title: `Aula ${suffix}`, position: 1, durationSec: 600 },
  });
  lessonId = lesson.id;

  await prisma.lessonTranscript.create({
    data: {
      lessonId,
      status: "completed",
      model: "whisper-large-v3",
      textFull:
        "Nesta aula estudamos função afim, coeficiente angular e coeficiente linear. " +
        "A forma geral é f(x) = ax + b. O coeficiente a indica a inclinação e b o ponto onde o gráfico corta o eixo y.",
      completedAt: new Date(),
    },
  });

  await prisma.lessonStudyMaterial.create({
    data: {
      lessonId,
      status: "completed",
      pipelineVersion: "1",
      transcriptHash: `hash-${suffix}`,
      model: "gemini-test",
      summaryJson: JSON.stringify(
        "A aula apresenta a função afim, sua forma geral e o papel dos coeficientes angular e linear.",
      ),
      conceptsJson: JSON.stringify([
        { term: "Função afim", definition: "Função do primeiro grau escrita como f(x) = ax + b." },
      ]),
      formulasJson: JSON.stringify([
        { name: "Forma geral", expression: "f(x) = ax + b", when: "Funções do primeiro grau" },
      ]),
      examPointsJson: JSON.stringify(["O coeficiente a indica a inclinação da reta."]),
      reviewJson: JSON.stringify([]),
      flashcardsJson: JSON.stringify([]),
      metaJson: JSON.stringify({}),
    },
  });
});

afterAll(async () => {
  await prisma.question.deleteMany({ where: { moduleId } });
  await prisma.questionTopic.deleteMany({ where: { subjectId } });
  await prisma.lessonQuestionGeneration.deleteMany({ where: { lessonId } });
  await prisma.lessonStudyMaterial.deleteMany({ where: { lessonId } });
  await prisma.lessonTranscript.deleteMany({ where: { lessonId } });
  await prisma.lesson.deleteMany({ where: { id: lessonId } });
  await prisma.module.deleteMany({ where: { id: moduleId } });
  await prisma.subject.deleteMany({ where: { id: subjectId } });
});

describe("Geração de questões por aula concluída", () => {
  it("gera questões a partir do conteúdo real e armazena no banco central", async () => {
    const result = await generateLessonQuestions(lessonId, { generate: async () => payload(2) });

    expect(result.created).toBe(2);
    // O slug de teste não é exatamente "fisica", então o roteamento cai no Gemini.
    expect(result.provider).toBe("gemini");

    const stored = await prisma.question.findMany({
      where: { lessonId },
      orderBy: { createdAt: "asc" },
    });
    expect(stored).toHaveLength(2);
    expect(stored[0]?.origin).toBe("lesson");
    expect(stored[0]?.moduleId).toBe(moduleId);
    expect(stored[0]?.subtopic).toBe("Função afim");
    expect(stored[0]?.difficulty).toBe("medio");
    expect(stored[0]?.status).toBe("approved");
    expect(stored[0]?.qualityScore).toBeGreaterThan(0);
    expect(stored[0]?.topicId).toBeTruthy();
    expect(stored[0]?.resolution).toContain("Passo 1");
  });

  it("não duplica questões em uma nova tentativa da mesma aula", async () => {
    const result = await generateLessonQuestions(lessonId, { generate: async () => payload(2) });
    expect(result.created).toBe(0);

    const count = await prisma.question.count({ where: { lessonId } });
    expect(count).toBe(2);
  });

  it("descarta questões com alternativas incompletas ou gabarito inválido", async () => {
    const invalid = payload(1);
    invalid.questions[0]!.alternatives = invalid.questions[0]!.alternatives.slice(0, 4);
    const wrongAnswer = lessonQuestion(9, { correctOption: "D" });
    wrongAnswer.alternatives[3] = { key: "A", text: "chave repetida" };

    const result = await generateLessonQuestions(lessonId, {
      generate: async () => ({ questions: [invalid.questions[0]!, wrongAnswer] }),
    });
    expect(result.created).toBe(0);
  });

  it("descarta perguntas sobre a aula em vez do conteúdo", async () => {
    const metaStatement = lessonQuestion(21, {
      statement: "Questão 21: segundo os erros comuns destacados na aula, qual é a causa mais provável?",
    });
    const metaExplanation = lessonQuestion(22, {
      statement: "Questão 22: determine o coeficiente angular da reta descrita.",
      explanation: "A aula menciona que o coeficiente angular é a inclinação.",
    });
    const valid = lessonQuestion(23, {
      statement: "Questão 23: determine o valor de f(2) para f(x) = 3x + 1.",
    });

    const result = await generateLessonQuestions(lessonId, {
      generate: async () => ({ questions: [metaStatement, metaExplanation, valid] }),
    });

    expect(result.created).toBe(1);
    const storedMeta = await prisma.question.count({
      where: {
        lessonId,
        OR: [
          { statement: { contains: "destacados na aula" } },
          { explanation: { contains: "A aula menciona" } },
        ],
      },
    });
    expect(storedMeta).toBe(0);
  });

  it("aciona o fallback quando o provedor primário estoura o tempo", async () => {
    const { GeminiError } = await import("../src/lib/ai/gemini");
    const calls: string[] = [];
    const result = await generateLessonQuestions(lessonId, {
      generate: async ({ provider }) => {
        calls.push(provider);
        if (provider === "gemini") {
          throw new GeminiError("A geração demorou demais.", "timeout", 408);
        }
        return payload(3);
      },
    });

    expect(calls).toEqual(["gemini", "groq"]);
    expect(result.provider).toBe("groq");
    expect(result.created).toBeGreaterThan(0);
  });

  it("gera questões de cobertura para um módulo com pouca oferta", async () => {
    const result = await generateModuleQuestions(moduleId, 1, {
      generate: async () => ({ questions: [lessonQuestion(50, { topic: "Funções", difficulty: "dificil" })] }),
    });

    expect(result.created).toBe(1);
    const stored = await prisma.question.findFirst({
      where: { moduleId, origin: "module" },
    });
    expect(stored?.lessonId).toBeNull();
    expect(stored?.difficulty).toBe("dificil");
  });
});
