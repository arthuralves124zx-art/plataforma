import { beforeAll, describe, expect, it, vi } from "vitest";
import { OpenRouterError } from "../src/lib/ai/openrouter";
import { prisma } from "../src/lib/db";
import { ApiError } from "../src/lib/http";
import { env } from "../src/lib/env";
import { buildQuestionPrompt } from "../src/lib/questions/generation/prompt";
import { providerForSubject, resolveProvider } from "../src/lib/questions/generation/providers";
import {
  generateActivityRequestSchema,
  generatedPayloadSchema,
} from "../src/lib/questions/generation/schemas";
import { generateQuestionActivity, generateQuestionReasoning } from "../src/lib/questions/generation/service";

const suffix = Date.now().toString(36);

let userId = "";
let mathSubjectId = "";
let historySubjectId = "";
let mathTopicId = "";
let historyTopicId = "";

function generatedQuestion(index: number, correctOption: "A" | "B" | "C" | "D" | "E" = "B") {
  return {
    statement: `Questão ${index}: um enunciado suficientemente longo para passar da validação mínima do gerador de questões.`,
    alternatives: [
      { key: "A", text: "Alternativa A" },
      { key: "B", text: "Alternativa B" },
      { key: "C", text: "Alternativa C" },
      { key: "D", text: "Alternativa D" },
      { key: "E", text: "Alternativa E" },
    ],
    correctOption,
    explanation: "A alternativa correta está certa porque aplica corretamente o conceito estudado.",
    reasoning: "Primeiro identificamos os dados; depois aplicamos a relação; por fim conferimos o resultado.",
    topic: "Funções",
  };
}

function payload(count: number) {
  return { questions: Array.from({ length: count }, (_, index) => generatedQuestion(index + 1)) };
}

const activityAlternatives = JSON.stringify([
  { key: "A", text: "Alternativa A" },
  { key: "B", text: "Alternativa B" },
  { key: "C", text: "Alternativa C" },
  { key: "D", text: "Alternativa D" },
  { key: "E", text: "Alternativa E" },
]);

async function createActivity(options: {
  status?: "ready" | "completed";
  provider?: string;
  ownerId?: string;
  reasoning?: string;
} = {}) {
  return prisma.questionActivity.create({
    data: {
      userId: options.ownerId ?? userId,
      subjectId: mathSubjectId,
      difficulty: "medio",
      status: options.status ?? "completed",
      provider: options.provider ?? "openrouter",
      model: env.OPENROUTER_MATH_MODEL,
      items: {
        create: [
          {
            position: 1,
            statement:
              "Enunciado suficientemente longo para a questão de teste do passo a passo sob demanda.",
            alternatives: activityAlternatives,
            correctOption: "B",
            explanation: "A alternativa B está correta porque aplica o conceito estudado.",
            reasoning: options.reasoning ?? "",
            topicName: "Funções",
          },
        ],
      },
    },
    include: { items: true },
  });
}

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { name: "Gerador Teste", email: `gerador-${suffix}@test.local`, passwordHash: "x" },
  });
  userId = user.id;

  const math = await prisma.subject.upsert({
    where: { slug: "matematica" },
    create: { name: "Matemática", slug: "matematica", accent: "#38bdf8" },
    update: {},
  });
  mathSubjectId = math.id;
  const history = await prisma.subject.upsert({
    where: { slug: "historia" },
    create: { name: "História", slug: "historia", accent: "#fbbf24" },
    update: {},
  });
  historySubjectId = history.id;

  const mathTopic = await prisma.questionTopic.upsert({
    where: { subjectId_slug: { subjectId: math.id, slug: `funcoes-${suffix}` } },
    create: { subjectId: math.id, name: "Funções", slug: `funcoes-${suffix}`, sortOrder: 1 },
    update: {},
  });
  mathTopicId = mathTopic.id;
  const historyTopic = await prisma.questionTopic.upsert({
    where: { subjectId_slug: { subjectId: history.id, slug: `brasil-republica-${suffix}` } },
    create: { subjectId: history.id, name: "República", slug: `brasil-republica-${suffix}`, sortOrder: 1 },
    update: {},
  });
  historyTopicId = historyTopic.id;
});

describe("Roteamento de provedores", () => {
  it("usa DeepSeek/OpenRouter para Matemática, Física e Cálculo", () => {
    expect(providerForSubject("matematica")).toBe("openrouter");
    expect(providerForSubject("fisica")).toBe("openrouter");
    expect(providerForSubject("calculo")).toBe("openrouter");
  });

  it("usa Gemini para as demais matérias", () => {
    for (const slug of ["portugues", "literatura", "historia", "geografia", "biologia", "quimica", "filosofia", "sociologia", "ingles"]) {
      expect(providerForSubject(slug)).toBe("gemini");
    }
  });

  it("expõe os modelos configuráveis por ambiente", () => {
    const math = resolveProvider("matematica");
    const history = resolveProvider("historia");
    expect(math.model).toBe(
      process.env.OPENROUTER_MATH_MODEL ?? "nvidia/nemotron-3-ultra-550b-a55b:free",
    );
    expect(history.model).toBe(process.env.GEMINI_QUESTION_MODEL ?? "gemini-3.5-flash");
  });
});

describe("Prompt e validação de entrada", () => {
  it("inclui dificuldade, quantidade, rubrica e exigência de LaTeX em exatas", () => {
    const prompt = buildQuestionPrompt({
      subjectName: "Física",
      subjectSlug: "fisica",
      topicName: null,
      topicNames: ["Cinemática", "Dinâmica"],
      difficulty: "dificil",
      count: 3,
      provider: "openrouter",
    });

    expect(prompt).toContain("exatamente 3");
    expect(prompt).toContain("difícil");
    expect(prompt).toContain("LaTeX");
    expect(prompt).toContain("Cinemática");
    expect(prompt).toContain("correctOption");
    expect(prompt).toContain("4 ou mais passos");
    expect(prompt).not.toContain('"reasoning"');
    expect(prompt).toContain("sob demanda");
  });

  it("inclui LaTeX e validação de cálculos para Cálculo", () => {
    const prompt = buildQuestionPrompt({
      subjectName: "Cálculo",
      subjectSlug: "calculo",
      topicName: "Derivadas",
      topicNames: ["Limites e continuidade", "Derivadas", "Integrais"],
      difficulty: "dificil",
      count: 2,
      provider: "openrouter",
    });

    expect(prompt).toContain("Assunto obrigatório: Derivadas");
    expect(prompt).toContain("$...$");
    expect(prompt).toContain("recalcule");
    expect(prompt).toContain("CÁLCULO");
    expect(prompt).toContain("PROFUNDIDADE");
  });

  it("não adiciona bloco de LaTeX para matérias de humanas", () => {
    const prompt = buildQuestionPrompt({
      subjectName: "História",
      subjectSlug: "historia",
      topicName: "República",
      topicNames: ["República"],
      difficulty: "medio",
      count: 2,
      provider: "gemini",
    });

    expect(prompt).toContain("Assunto obrigatório: República");
    expect(prompt).not.toContain("MATEMÁTICA/FÍSICA");
  });

  it("valida o payload do pedido", () => {
    expect(generateActivityRequestSchema.safeParse({ subjectId: "s", difficulty: "medio", count: 5 }).success).toBe(true);
    expect(generateActivityRequestSchema.safeParse({ subjectId: "s", difficulty: "impossivel", count: 5 }).success).toBe(false);
    expect(generateActivityRequestSchema.safeParse({ subjectId: "s", difficulty: "medio", count: 0 }).success).toBe(false);
    expect(generateActivityRequestSchema.safeParse({ subjectId: "s", difficulty: "medio", count: 11 }).success).toBe(false);
  });

  it("valida o formato da resposta da IA", () => {
    expect(generatedPayloadSchema.safeParse(payload(2)).success).toBe(true);
    const broken = payload(1) as { questions: Array<Record<string, unknown>> };
    broken.questions[0]!.correctOption = "Z";
    expect(generatedPayloadSchema.safeParse(broken).success).toBe(false);

    const withoutReasoning = { ...generatedQuestion(1) } as Record<string, unknown>;
    delete withoutReasoning.reasoning;
    expect(generatedPayloadSchema.safeParse({ questions: [withoutReasoning] }).success).toBe(true);
  });
});

describe("Serviço de geração", () => {
  it("persiste a atividade com provedor e questões normalizadas", async () => {
    const activity = await generateQuestionActivity(
      { userId, subjectId: mathSubjectId, topicId: mathTopicId, difficulty: "medio", count: 2 },
      { generate: async () => payload(2) },
    );

    expect(activity.provider).toBe("openrouter");
    expect(activity.status).toBe("ready");
    expect(activity.items).toHaveLength(2);
    expect(activity.items[0]?.correctOption).toBe("B");
    expect(activity.items[0]?.topicName).toBe("Funções");
    expect(activity.items[0]?.alternatives).toContain('"key":"A"');
    // A geração padrão não traz o passo a passo.
    expect(activity.items[0]?.reasoning).toBe("");
  });

  it("usa Gemini na atividade de humanas", async () => {
    const activity = await generateQuestionActivity(
      { userId, subjectId: historySubjectId, topicId: null, difficulty: "facil", count: 1 },
      { generate: async () => payload(1) },
    );
    expect(activity.provider).toBe("gemini");
    expect(activity.difficulty).toBe("facil");
  });

  it("rejeita quantidade diferente da pedida", async () => {
    await expect(
      generateQuestionActivity(
        { userId, subjectId: mathSubjectId, topicId: null, difficulty: "medio", count: 2 },
        { generate: async () => payload(1) },
      ),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("faz no máximo uma tentativa de reparo quando o formato vem inválido", async () => {
    const calls: number[] = [];
    const activity = await generateQuestionActivity(
      { userId, subjectId: mathSubjectId, topicId: null, difficulty: "medio", count: 1 },
      {
        generate: async () => {
          calls.push(1);
          if (calls.length === 1) return { questions: [{ statement: "curto" }] };
          return payload(1);
        },
      },
    );

    expect(calls).toHaveLength(2);
    expect(activity.items).toHaveLength(1);
  });

  it("desiste após uma tentativa de reparo sem formato válido", async () => {
    const generate = vi.fn(async () => ({ questions: [{ statement: "curto" }] }));
    await expect(
      generateQuestionActivity(
        { userId, subjectId: mathSubjectId, topicId: null, difficulty: "medio", count: 1 },
        { generate },
      ),
    ).rejects.toMatchObject({ status: 502 });
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("rejeita questões repetidas na mesma atividade", async () => {
    await expect(
      generateQuestionActivity(
        { userId, subjectId: mathSubjectId, topicId: null, difficulty: "medio", count: 2 },
        { generate: async () => ({ questions: [generatedQuestion(1), generatedQuestion(1)] }) },
      ),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("rejeita alternativas incompletas/repetidas", async () => {
    const duplicatedKeys = payload(1);
    duplicatedKeys.questions[0]!.alternatives = [
      { key: "A", text: "A" },
      { key: "A", text: "A2" },
      { key: "B", text: "B" },
      { key: "C", text: "C" },
      { key: "D", text: "D" },
    ];
    await expect(
      generateQuestionActivity(
        { userId, subjectId: mathSubjectId, topicId: null, difficulty: "medio", count: 1 },
        { generate: async () => duplicatedKeys },
      ),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("aciona o fallback Groq quando o provedor primário responde 429", async () => {
    const calls: string[] = [];
    const activity = await generateQuestionActivity(
      { userId, subjectId: mathSubjectId, topicId: null, difficulty: "medio", count: 1 },
      {
        generate: async ({ provider }) => {
          calls.push(provider);
          if (provider === "openrouter") {
            throw new OpenRouterError("rate limit", "http", 429, 2);
          }
          return payload(1);
        },
      },
    );

    expect(calls).toEqual(["openrouter", "groq"]);
    expect(activity.provider).toBe("groq");
    expect(activity.model).toBe(env.GROQ_QUESTION_MODEL);
  });

  it("aciona o fallback Groq em indisponibilidade transitória do provedor", async () => {
    const calls: string[] = [];
    const activity = await generateQuestionActivity(
      { userId, subjectId: mathSubjectId, topicId: null, difficulty: "medio", count: 1 },
      {
        generate: async ({ provider }) => {
          calls.push(provider);
          if (provider === "openrouter") {
            throw new OpenRouterError("falha interna", "http", 503);
          }
          return payload(1);
        },
      },
    );

    expect(calls).toEqual(["openrouter", "groq"]);
    expect(activity.provider).toBe("groq");
  });

  it("aciona o fallback Groq quando o provedor primário estoura o tempo", async () => {
    const calls: string[] = [];
    const activity = await generateQuestionActivity(
      { userId, subjectId: mathSubjectId, topicId: null, difficulty: "medio", count: 1 },
      {
        generate: async ({ provider }) => {
          calls.push(provider);
          if (provider === "openrouter") {
            throw new OpenRouterError("A geração demorou demais.", "timeout", 408);
          }
          return payload(1);
        },
      },
    );

    expect(calls).toEqual(["openrouter", "groq"]);
    expect(activity.provider).toBe("groq");
  });

  it("não aciona o fallback em erro definitivo do provedor", async () => {
    const generate = vi.fn(async () => {
      throw new OpenRouterError("requisição inválida", "http", 400);
    });
    await expect(
      generateQuestionActivity(
        { userId, subjectId: mathSubjectId, topicId: null, difficulty: "medio", count: 1 },
        { generate },
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("rejeita assunto de outra matéria", async () => {
    await expect(
      generateQuestionActivity(
        { userId, subjectId: mathSubjectId, topicId: historyTopicId, difficulty: "medio", count: 1 },
        { generate: async () => payload(1) },
      ),
    ).rejects.toBeInstanceOf(ApiError);
  });
});

describe("Passo a passo sob demanda", () => {
  it("gera somente quando solicitado e reutiliza o cache", async () => {
    const activity = await createActivity();
    const generate = vi.fn(async () => ({
      reasoning: "Passo 1: identificar os dados. Passo 2: aplicar a relação. Passo 3: conferir o resultado.",
    }));

    const first = await generateQuestionReasoning(
      { userId, activityId: activity.id, position: 1 },
      { generate },
    );
    expect(first.cached).toBe(false);
    expect(first.reasoning).toContain("Passo 1");
    expect(generate).toHaveBeenCalledTimes(1);

    const stored = await prisma.questionActivityItem.findUniqueOrThrow({
      where: { activityId_position: { activityId: activity.id, position: 1 } },
    });
    expect(stored.reasoning).toContain("Passo 1");

    const notCalled = vi.fn(async () => {
      throw new Error("não deveria chamar a IA novamente");
    });
    const second = await generateQuestionReasoning(
      { userId, activityId: activity.id, position: 1 },
      { generate: notCalled },
    );
    expect(second.cached).toBe(true);
    expect(second.reasoning).toBe(first.reasoning);
    expect(notCalled).not.toHaveBeenCalled();
  });

  it("não gera antes de finalizar a atividade", async () => {
    const activity = await createActivity({ status: "ready" });
    await expect(
      generateQuestionReasoning(
        { userId, activityId: activity.id, position: 1 },
        { generate: async () => ({ reasoning: "Passo 1: nada." }) },
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("não deixa outro aluno pedir o passo a passo", async () => {
    const activity = await createActivity();
    await expect(
      generateQuestionReasoning(
        { userId: "outro-aluno", activityId: activity.id, position: 1 },
        { generate: async () => ({ reasoning: "Passo 1: nada." }) },
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("rejeita resposta vazia ou fora do formato", async () => {
    const activity = await createActivity();
    await expect(
      generateQuestionReasoning(
        { userId, activityId: activity.id, position: 1 },
        { generate: async () => ({ reasoning: "" }) },
      ),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("aciona o fallback Groq no passo a passo em 429", async () => {
    const activity = await createActivity({ provider: "openrouter" });
    const calls: string[] = [];
    const result = await generateQuestionReasoning(
      { userId, activityId: activity.id, position: 1 },
      {
        generate: async ({ provider }) => {
          calls.push(provider);
          if (provider === "openrouter") {
            throw new OpenRouterError("rate limit", "http", 429, 2);
          }
          return { reasoning: "Passo 1: resolver pelo fallback. Passo 2: conferir." };
        },
      },
    );

    expect(calls).toEqual(["openrouter", "groq"]);
    expect(result.cached).toBe(false);
    expect(result.reasoning).toContain("fallback");
  });
});
