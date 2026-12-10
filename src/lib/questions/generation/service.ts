import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import { GeminiError, generateGeminiJson } from "@/lib/ai/gemini";
import { GroqError, generateGroqJson } from "@/lib/ai/groq";
import { OpenRouterError, generateOpenRouterJson } from "@/lib/ai/openrouter";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { ApiError } from "@/lib/http";
import { logger } from "@/lib/logger";
import { parseAlternatives } from "@/lib/questions/schemas";
import { questionSourceHash } from "../hash";
import { buildQuestionPrompt, buildReasoningPrompt } from "./prompt";
import { resolveFallbackProvider, resolveProvider } from "./providers";
import {
  generatedPayloadSchema,
  generatedQuestionsJsonSchema,
  reasoningJsonSchema,
  reasoningPayloadSchema,
  type GeneratedQuestionPayload,
} from "./schemas";
import type { GenerateActivityInput, ProviderResolution, QuestionProvider } from "./types";

export type QuestionActivityWithRelations = Prisma.QuestionActivityGetPayload<{
  include: { subject: true; topic: true; items: true };
}>;

export type GenerateActivityDeps = {
  /** Injetável nos testes para não chamar a IA de verdade. */
  generate?: (input: { provider: QuestionProvider; model: string; prompt: string }) => Promise<unknown>;
};

type NormalizedQuestion = {
  statement: string;
  alternatives: Array<{ key: "A" | "B" | "C" | "D" | "E"; text: string }>;
  correctOption: "A" | "B" | "C" | "D" | "E";
  explanation: string;
  reasoning: string;
  topicName: string;
  sourceHash: string;
};

export type GenerateFn = (input: { provider: QuestionProvider; model: string; prompt: string }) => Promise<unknown>;

type ProviderCallInput<T> = {
  provider: QuestionProvider;
  model: string;
  prompt: string;
  schema: z.ZodType<T>;
  maxOutputTokens: number;
  temperature: number;
  label: string;
  normalize?: "questions" | "reasoning";
  jsonSchema?: Record<string, unknown>;
};

export async function callProvider<T>(input: ProviderCallInput<T>): Promise<T> {
  if (input.provider === "openrouter") {
    return generateOpenRouterJson({
      prompt: input.prompt,
      schema: input.schema,
      model: input.model,
      timeoutMs: env.QUESTION_AI_TIMEOUT_MS,
      maxOutputTokens: input.maxOutputTokens,
      temperature: input.temperature,
      normalize: input.normalize,
      label: input.label,
    });
  }

  if (input.provider === "groq") {
    return generateGroqJson({
      prompt: input.prompt,
      schema: input.schema,
      model: input.model,
      timeoutMs: env.QUESTION_AI_TIMEOUT_MS,
      maxOutputTokens: input.maxOutputTokens,
      temperature: input.temperature,
      normalize: input.normalize,
      label: input.label,
    });
  }

  return generateGeminiJson({
    prompt: input.prompt,
    schema: input.schema,
    model: input.model,
    timeoutMs: env.QUESTION_AI_TIMEOUT_MS,
    maxOutputTokens: input.maxOutputTokens,
    temperature: input.temperature,
    normalize: input.normalize,
    jsonSchema: input.jsonSchema,
    label: input.label,
  });
}

async function defaultGenerate(input: {
  provider: QuestionProvider;
  model: string;
  prompt: string;
}): Promise<unknown> {
  return callProvider({
    ...input,
    schema: generatedPayloadSchema,
    maxOutputTokens: 24_000,
    temperature: 0.55,
    normalize: "questions",
    jsonSchema: generatedQuestionsJsonSchema,
    label: "question-generation",
  });
}

async function defaultReasoningGenerate(input: {
  provider: QuestionProvider;
  model: string;
  prompt: string;
}): Promise<unknown> {
  return callProvider({
    ...input,
    schema: reasoningPayloadSchema,
    maxOutputTokens: 6_000,
    temperature: 0.3,
    normalize: "reasoning",
    jsonSchema: reasoningJsonSchema,
    label: "question-reasoning",
  });
}

export function isFormatError(error: unknown): boolean {
  if (error instanceof OpenRouterError) return error.kind === "invalid";
  if (error instanceof GeminiError) return error.kind === "invalid";
  if (error instanceof GroqError) return error.kind === "invalid";
  return false;
}

/** Cria o gerador padrão (com normalização) para um schema de questões. */
export function createQuestionGenerator<T>(options: {
  schema: z.ZodType<T>;
  jsonSchema?: Record<string, unknown>;
  label: string;
  normalize?: "questions" | "reasoning";
  maxOutputTokens?: number;
  temperature?: number;
}): GenerateFn {
  return (input) =>
    callProvider({
      ...input,
      schema: options.schema,
      maxOutputTokens: options.maxOutputTokens ?? 24_000,
      temperature: options.temperature ?? 0.55,
      normalize: options.normalize ?? "questions",
      jsonSchema: options.jsonSchema,
      label: options.label,
    });
}

function buildRepairPrompt(prompt: string): string {
  return [
    "A resposta anterior foi rejeitada porque não seguiu o formato exigido.",
    "Gere novamente a resposta completa, corrigindo o formato.",
    "Responda SOMENTE com um JSON válido, sem markdown e sem texto antes ou depois do JSON.",
    "Mantenha exatamente a mesma tarefa e as mesmas regras do pedido original abaixo.",
    "Mantenha rigorosamente o idioma português do Brasil; não traduza para inglês.",
    "",
    prompt,
  ].join("\n");
}

/**
 * Executa a geração e, se o resultado não passar na validação, faz no máximo
 * uma tentativa controlada de correção com o mesmo provedor/modelo.
 */
export async function generateWithRepair<T>(
  generate: GenerateFn,
  provider: QuestionProvider,
  model: string,
  prompt: string,
  parse: (payload: unknown) => T | null,
  label: string,
): Promise<T> {
  try {
    const payload = await generate({ provider, model, prompt });
    const parsed = parse(payload);
    if (parsed !== null) return parsed;
    logger.warn("Resposta da IA fora do formato; tentando reparo único", {
      provider,
      model,
      label,
      stage: "initial",
    });
  } catch (error) {
    if (!isFormatError(error)) throw error;
    logger.warn("Resposta da IA fora do formato; tentando reparo único", {
      provider,
      model,
      label,
      stage: "provider",
      error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
    });
  }

  const repaired = await generate({ provider, model, prompt: buildRepairPrompt(prompt) });
  const parsed = parse(repaired);
  if (parsed !== null) return parsed;

  logger.warn("Reparo único não resolveu o formato da resposta", { provider, model, label });
  throw new ApiError(502, "A IA devolveu uma resposta fora do formato esperado. Tente novamente.");
}

export function isRateLimited(error: unknown): boolean {
  if (error instanceof OpenRouterError) return error.status === 429;
  if (error instanceof GeminiError) return error.status === 429;
  if (error instanceof GroqError) return error.status === 429;
  return false;
}

/**
 * Falha temporária do provedor (indisponibilidade, 5xx ou rede), em que tentar
 * outro provedor tende a resolver. Erros de configuração, formato ou requisição
 * inválida não entram aqui: repetir no fallback não ajudaria.
 */
export function isTransientProviderError(error: unknown): boolean {
  const transient = (kind: string, status: number) => kind === "network" || status >= 500;
  if (error instanceof OpenRouterError) return transient(error.kind, error.status);
  if (error instanceof GeminiError) return transient(error.kind, error.status);
  if (error instanceof GroqError) return transient(error.kind, error.status);
  return false;
}

/**
 * O provedor primário estourou o tempo de resposta. A transcrição longa pode
 * deixar o Gemini lento; nesse caso o fallback costuma concluir em menos tempo,
 * então o timeout também deve acionar outro provedor (não é erro definitivo).
 */
export function isProviderTimeout(error: unknown): boolean {
  if (error instanceof OpenRouterError) return error.kind === "timeout";
  if (error instanceof GeminiError) return error.kind === "timeout";
  if (error instanceof GroqError) return error.kind === "timeout";
  return false;
}

/** Erros em que tentar o provedor de fallback é razoável. */
export function canUseFallback(error: unknown): boolean {
  return isRateLimited(error) || isTransientProviderError(error) || isProviderTimeout(error);
}

export function providerUnavailable(error: unknown, provider: QuestionProvider): never {
  logger.warn("Falha na geração de questões por IA", {
    provider,
    error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
  });

  if (error instanceof OpenRouterError) {
    if (error.kind === "config") {
      throw new ApiError(503, "A geração por IA está temporariamente indisponível para esta matéria.");
    }
    if (error.kind === "timeout") {
      throw new ApiError(504, "A geração demorou demais. Tente novamente com menos questões.");
    }
    if (error.kind === "invalid") {
      throw new ApiError(502, "A IA devolveu uma resposta fora do formato esperado. Tente novamente.");
    }
    if (error.status === 429) {
      throw new ApiError(429, "Muitas gerações em pouco tempo. Aguarde alguns instantes e tente novamente.", {
        retryAfterMs: error.retryAfterSec ? error.retryAfterSec * 1000 : undefined,
      });
    }
    throw new ApiError(503, "A IA está temporariamente indisponível. Tente novamente em instantes.");
  }

  if (error instanceof GeminiError) {
    if (error.kind === "config") {
      throw new ApiError(503, "A geração por IA está temporariamente indisponível para esta matéria.");
    }
    if (error.kind === "timeout") {
      throw new ApiError(504, "A geração demorou demais. Tente novamente com menos questões.");
    }
    if (error.kind === "blocked") {
      throw new ApiError(422, "A IA recusou o conteúdo solicitado. Tente outro assunto.");
    }
    if (error.kind === "invalid") {
      throw new ApiError(502, "A IA devolveu uma resposta fora do formato esperado. Tente novamente.");
    }
    if (error.status === 429) {
      throw new ApiError(429, "Muitas gerações em pouco tempo. Aguarde alguns instantes e tente novamente.", {
        retryAfterMs: error.retryAfterSec ? error.retryAfterSec * 1000 : undefined,
      });
    }
    throw new ApiError(503, "A IA está temporariamente indisponível. Tente novamente em instantes.");
  }

  if (error instanceof GroqError) {
    if (error.kind === "config") {
      throw new ApiError(503, "A geração por IA está temporariamente indisponível para esta matéria.");
    }
    if (error.kind === "timeout") {
      throw new ApiError(504, "A geração demorou demais. Tente novamente com menos questões.");
    }
    if (error.kind === "invalid") {
      throw new ApiError(502, "A IA devolveu uma resposta fora do formato esperado. Tente novamente.");
    }
    if (error.status === 429) {
      throw new ApiError(429, "Muitas gerações em pouco tempo. Aguarde alguns instantes e tente novamente.", {
        retryAfterMs: error.retryAfterSec ? error.retryAfterSec * 1000 : undefined,
      });
    }
    throw new ApiError(503, "A IA está temporariamente indisponível. Tente novamente em instantes.");
  }

  throw error;
}

function normalizeQuestion(
  question: GeneratedQuestionPayload,
  fallbackTopic: string | null,
): NormalizedQuestion | null {
  const alternatives = question.alternatives
    .slice()
    .sort((left, right) => left.key.localeCompare(right.key))
    .map((alternative) => ({ key: alternative.key, text: alternative.text.trim() }));
  const keys = new Set(alternatives.map((alternative) => alternative.key));
  const requiredKeys = ["A", "B", "C", "D", "E"] as const;
  if (keys.size !== 5 || !requiredKeys.every((key) => keys.has(key))) return null;
  if (!keys.has(question.correctOption)) return null;

  const statement = question.statement.trim();
  return {
    statement,
    alternatives,
    correctOption: question.correctOption,
    explanation: question.explanation.trim(),
    // O passo a passo não faz parte da geração padrão; é criado sob demanda.
    reasoning: "",
    topicName: (question.topic || fallbackTopic || "Assunto relacionado").trim().slice(0, 200),
    sourceHash: questionSourceHash(statement, alternatives),
  };
}

function parseGeneratedQuestions(
  payload: unknown,
  count: number,
  fallbackTopic: string | null,
): NormalizedQuestion[] | null {
  const parsed = generatedPayloadSchema.safeParse(payload);
  if (!parsed.success) return null;
  if (parsed.data.questions.length !== count) return null;

  const normalized: NormalizedQuestion[] = [];
  const seen = new Set<string>();
  for (const question of parsed.data.questions) {
    const item = normalizeQuestion(question, fallbackTopic);
    if (!item) return null;
    if (seen.has(item.sourceHash)) return null;
    seen.add(item.sourceHash);
    normalized.push(item);
  }
  return normalized;
}

export async function generateQuestionActivity(
  input: GenerateActivityInput,
  deps: GenerateActivityDeps = {},
): Promise<QuestionActivityWithRelations> {
  const subject = await prisma.subject.findUnique({
    where: { id: input.subjectId },
    include: {
      questionTopics: {
        where: { parentId: null },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        include: {
          children: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }] },
        },
      },
    },
  });
  if (!subject) throw new ApiError(400, "Matéria inválida.");

  let topic: { id: string; name: string } | null = null;
  if (input.topicId) {
    const found = await prisma.questionTopic.findUnique({
      where: { id: input.topicId },
      select: { id: true, name: true, subjectId: true },
    });
    if (!found || found.subjectId !== subject.id) {
      throw new ApiError(400, "Assunto inválido para esta matéria.");
    }
    topic = { id: found.id, name: found.name };
  }

  const topicNames = topic
    ? [topic.name]
    : Array.from(
        new Set(
          subject.questionTopics.flatMap((parent) => [parent.name, ...parent.children.map((child) => child.name)]),
        ),
      ).slice(0, 80);

  const resolution = resolveProvider(subject.slug);
  if (!resolution.configured && !deps.generate) {
    throw new ApiError(503, "A geração por IA está temporariamente indisponível para esta matéria.");
  }

  const prompt = buildQuestionPrompt({
    subjectName: subject.name,
    subjectSlug: subject.slug,
    topicName: topic?.name ?? null,
    topicNames,
    difficulty: input.difficulty,
    count: input.count,
    provider: resolution.provider,
  });

  const generate = deps.generate ?? defaultGenerate;
  const parse = (payload: unknown) => parseGeneratedQuestions(payload, input.count, topic?.name ?? null);
  let used: ProviderResolution = resolution;
  let normalized: NormalizedQuestion[];

  try {
    normalized = await generateWithRepair(
      generate,
      resolution.provider,
      resolution.model,
      prompt,
      parse,
      "question-generation",
    );
  } catch (error) {
    const fallback = resolveFallbackProvider();
    const canFallback =
      canUseFallback(error) &&
      fallback.provider !== resolution.provider &&
      (fallback.configured || Boolean(deps.generate));

    if (!canFallback) {
      providerUnavailable(error, resolution.provider);
    }

    logger.warn("Provedor primário indisponível; acionando fallback", {
      from: resolution.provider,
      fromModel: resolution.model,
      to: fallback.provider,
      toModel: fallback.model,
    });

    try {
      normalized = await generateWithRepair(
        generate,
        fallback.provider,
        fallback.model,
        prompt,
        parse,
        "question-generation-fallback",
      );
      used = fallback;
    } catch (fallbackError) {
      providerUnavailable(fallbackError, fallback.provider);
    }
  }

  return prisma.questionActivity.create({
    data: {
      userId: input.userId,
      subjectId: subject.id,
      topicId: topic?.id ?? null,
      difficulty: input.difficulty,
      status: "ready",
      provider: used.provider,
      model: used.model,
      items: {
        create: normalized.map((question, index) => ({
          position: index + 1,
          statement: question.statement,
          alternatives: JSON.stringify(question.alternatives),
          correctOption: question.correctOption,
          explanation: question.explanation,
          reasoning: question.reasoning,
          topicName: question.topicName,
        })),
      },
    },
    include: {
      subject: true,
      topic: true,
      items: { orderBy: { position: "asc" } },
    },
  });
}

export type GenerateReasoningDeps = {
  /** Injetável nos testes para não chamar a IA de verdade. */
  generate?: (input: { provider: QuestionProvider; model: string; prompt: string }) => Promise<unknown>;
};

export type GenerateReasoningResult = {
  reasoning: string;
  cached: boolean;
};

/**
 * Gera o passo a passo sob demanda, apenas para uma questão já finalizada.
 * O resultado fica salvo no item e as próximas consultas usam o cache.
 */
export async function generateQuestionReasoning(
  input: { userId: string; activityId: string; position: number },
  deps: GenerateReasoningDeps = {},
): Promise<GenerateReasoningResult> {
  const activity = await prisma.questionActivity.findUnique({
    where: { id: input.activityId },
    include: {
      subject: { select: { name: true } },
      items: true,
    },
  });
  if (!activity || activity.userId !== input.userId) {
    throw new ApiError(404, "Atividade não encontrada.");
  }
  if (activity.status !== "completed") {
    throw new ApiError(409, "Finalize a atividade antes de pedir o passo a passo.");
  }

  const item = activity.items.find((entry) => entry.position === input.position);
  if (!item) throw new ApiError(400, "Questão inválida para esta atividade.");
  if (item.reasoning.trim()) {
    return { reasoning: item.reasoning, cached: true };
  }

  const provider: QuestionProvider =
    activity.provider === "openrouter" || activity.provider === "groq" || activity.provider === "gemini"
      ? activity.provider
      : "gemini";

  const prompt = buildReasoningPrompt({
    subjectName: activity.subject.name,
    statement: item.statement,
    alternatives: parseAlternatives(item.alternatives),
    correctOption: item.correctOption,
    explanation: item.explanation,
  });

  const generate = deps.generate ?? defaultReasoningGenerate;
  const parse = (payload: unknown) => {
    const parsed = reasoningPayloadSchema.safeParse(payload);
    if (!parsed.success) return null;
    const value = parsed.data.reasoning.trim();
    return value ? value : null;
  };
  let usedProvider = provider;
  let usedModel = activity.model;
  let reasoning: string;

  try {
    reasoning = await generateWithRepair(generate, provider, usedModel, prompt, parse, "question-reasoning");
  } catch (error) {
    const fallback = resolveFallbackProvider();
    const canFallback =
      canUseFallback(error) &&
      provider !== fallback.provider &&
      (fallback.configured || Boolean(deps.generate));

    if (!canFallback) {
      providerUnavailable(error, provider);
    }

    logger.warn("Provedor indisponível ao gerar passo a passo; acionando fallback", {
      from: provider,
      fromModel: usedModel,
      to: fallback.provider,
      toModel: fallback.model,
    });

    try {
      reasoning = await generateWithRepair(
        generate,
        fallback.provider,
        fallback.model,
        prompt,
        parse,
        "question-reasoning-fallback",
      );
      usedProvider = fallback.provider;
      usedModel = fallback.model;
    } catch (fallbackError) {
      providerUnavailable(fallbackError, fallback.provider);
    }
  }

  await prisma.questionActivityItem.update({
    where: { activityId_position: { activityId: input.activityId, position: input.position } },
    data: { reasoning },
  });

  logger.info("Passo a passo gerado sob demanda", {
    activityId: activity.id,
    provider: usedProvider,
    model: usedModel,
  });

  return { reasoning, cached: false };
}
