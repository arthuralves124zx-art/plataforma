import type { z } from "zod";
import { createHash } from "node:crypto";
import { getTranscriptBundle, readStoredMaterial } from "@/lib/ai/store";
import type { StoredMaterial } from "@/lib/ai/material-schema";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { ApiError } from "@/lib/http";
import { logger } from "@/lib/logger";
import { questionSourceHash } from "../hash";
import { slugify } from "@/lib/validation";
import {
  buildSourceQuestionPrompt,
  type QuestionSourceMaterial,
} from "./lesson-prompt";
import { resolveFallbackProvider, resolveProvider } from "./providers";
import {
  createQuestionGenerator,
  generateWithRepair,
  isRateLimited,
  isTransientProviderError,
  providerUnavailable,
  type GenerateFn,
} from "./service";
import { lessonPayloadJsonSchema, lessonPayloadSchema, lessonQuestionSchema } from "./schemas";
import type { QuestionProvider } from "./types";

type LessonQuestion = z.infer<typeof lessonQuestionSchema>;

export type GenerateLessonResult = {
  created: number;
  requested: number;
  provider: string;
  model: string;
  sourceHash: string;
};

export type LessonGenerationDeps = {
  generate?: GenerateFn;
};

type TopicIndex = {
  bySlug: Map<string, { id: string; canonical: string }>;
  byId: Map<string, string>;
  names: string[];
};

function hashSource(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function clip(value: string, max: number): string {
  const text = (value ?? "").trim();
  return text.length <= max ? text : text.slice(0, max).trim();
}

function flattenTopics(topics: StoredMaterial["summary"]["topics"]) {
  const output: Array<{ title: string; keyIdea: string; explanation: string }> = [];
  const walk = (nodes: StoredMaterial["summary"]["topics"]) => {
    for (const topic of nodes) {
      output.push({
        title: topic.title,
        keyIdea: topic.keyIdea ?? "",
        explanation: topic.explanation ?? "",
      });
      if (topic.children?.length) walk(topic.children);
    }
  };
  walk(topics);
  return output;
}

/** Junta tópicos (inclusive filhos) em uma lista plana e curta. */
function flattenSummaryTopics(material: StoredMaterial | null) {
  return material?.summary?.topics ? flattenTopics(material.summary.topics) : [];
}

function parseJsonColumn<T>(value: string | null): T | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

async function topicIndexFor(subjectId: string): Promise<TopicIndex> {
  const rows = await prisma.questionTopic.findMany({
    where: { subjectId },
    select: { id: true, name: true, slug: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return {
    bySlug: new Map(rows.map((row) => [row.slug || slugify(row.name), { id: row.id, canonical: row.name }])),
    byId: new Map(rows.map((row) => [row.id, row.name])),
    names: rows.map((row) => row.name),
  };
}

/**
 * Reaproveita o assunto existente pelo slug; cria um apenas quando o conteúdo
 * realmente trouxe um assunto novo. Nunca cria subassunto artificialmente.
 */
async function resolveTopicId(subjectId: string, name: string, index: TopicIndex): Promise<string | null> {
  const clean = name.trim().slice(0, 200);
  if (!clean) return null;
  const slug = slugify(clean);
  const existing = index.bySlug.get(slug);
  if (existing) return existing.id;

  try {
    const created = await prisma.questionTopic.create({
      data: { subjectId, parentId: null, name: clean, slug, sortOrder: 0 },
      select: { id: true, name: true },
    });
    index.bySlug.set(slug, { id: created.id, canonical: created.name });
    index.names.push(created.name);
    return created.id;
  } catch {
    // Corrida com outra geração que criou o mesmo assunto.
    const found = await prisma.questionTopic.findUnique({
      where: { subjectId_slug: { subjectId, slug } },
      select: { id: true, name: true },
    });
    if (found) {
      index.bySlug.set(slug, { id: found.id, canonical: found.name });
      return found.id;
    }
    throw new ApiError(500, "Não foi possível resolver o assunto da questão.");
  }
}

function qualityScore(question: LessonQuestion): number {
  let score = 50;
  if (question.difficulty === "dificil") score += 12;
  else if (question.difficulty === "medio") score += 8;
  else score -= 12;

  if (question.explanation.length >= 120) score += 8;
  if (question.resolution.length >= 80) score += 8;
  if (question.statement.length >= 120) score += 6;

  const alternatives = question.alternatives.map((alternative) => alternative.text.trim());
  const averageLength = alternatives.reduce((sum, text) => sum + text.length, 0) / alternatives.length;
  if (averageLength >= 12) score += 6;
  if (alternatives.some((text) => text.length < 4)) score -= 8;
  if (new Set(alternatives.map((text) => text.toLowerCase())).size < 5) score -= 20;

  return Math.max(0, Math.min(100, score));
}

/**
 * Questões que perguntam sobre a aula em si ("na aula", "o professor
 * destacou") não avaliam o conteúdo. São descartadas mesmo quando o modelo as
 * produz, para não contaminar o banco.
 */
const LESSON_META_REFERENCE = new RegExp(
  [
    "\\b(?:a|na|da|desta|dessa|esta|essa|à|nas|das)\\s+aula\\b",
    "\\baula\\s+(?:de|do|da|sobre|menciona|destaca|apresenta|explica|enfatiza|mostra|traz|orienta)\\b",
    "\\bvideoaula\\b",
    "\\bv[ií]deo(?:\\s*aula)?\\b",
    "\\btranscri[cç][aã]o\\b",
    "\\b(?:o|a)\\s+professor(?:a)?\\b",
    "\\bprofessor(?:a)?\\s+(?:menciona|destaca|explica|ensina|apresenta|falou|disse|mostra|orienta)\\b",
    "(?:segundo|conforme|de\\s+acordo\\s+com)\\s+(?:a|o)\\s+(?:aula|professor(?:a)?|v[ií]deo|material|resumo|transcri[cç][aã]o)",
    "(?:destacad|apontad|mencionad|cobrad)[ao]s?\\s+(?:na|pela|nessa|nesta)\\s+aula",
  ].join("|"),
  "i",
);

function referencesLesson(...texts: string[]): boolean {
  return texts.some((text) => Boolean(text) && LESSON_META_REFERENCE.test(text));
}

/** Garante 5 alternativas A–E, gabarito válido e ausência de repetição interna. */
function sanitizeQuestions(questions: LessonQuestion[]): Array<
  LessonQuestion & { alternatives: Array<{ key: "A" | "B" | "C" | "D" | "E"; text: string }> }
> {
  const output: Array<LessonQuestion & { alternatives: Array<{ key: "A" | "B" | "C" | "D" | "E"; text: string }> }> = [];
  const required = ["A", "B", "C", "D", "E"] as const;
  const seen = new Set<string>();

  for (const question of questions) {
    const alternatives = question.alternatives
      .slice()
      .sort((left, right) => left.key.localeCompare(right.key))
      .map((alternative) => ({ key: alternative.key, text: alternative.text.trim() }));
    const keys = new Set(alternatives.map((alternative) => alternative.key));
    if (keys.size !== 5 || !required.every((key) => keys.has(key))) continue;
    if (!keys.has(question.correctOption)) continue;

    if (
      referencesLesson(
        question.statement,
        question.explanation,
        question.resolution,
        ...alternatives.map((alternative) => alternative.text),
      )
    ) {
      continue;
    }

    // Rejeita alternativas textualmente idênticas: forte indício de duas
    // respostas corretas ou de distratores copiados.
    const uniqueTexts = new Set(
      alternatives.map((alternative) =>
        alternative.text
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, " ")
          .trim(),
      ),
    );
    if (uniqueTexts.size < 5) continue;

    const hash = questionSourceHash(question.statement.trim(), alternatives);
    if (seen.has(hash)) continue;
    seen.add(hash);

    output.push({ ...question, alternatives });
  }
  return output;
}

/**
 * Aceita o lote mesmo que uma questão isolada venha incompleta: as inválidas
 * são descartadas e as válidas seguem para o banco. Se nenhuma sobrar, o lote
 * inteiro é rejeitado e o reparo controlado entra em ação.
 */
function parseLessonQuestions(candidate: unknown): LessonQuestion[] | null {
  const record = candidate as { questions?: unknown } | null;
  if (!record || !Array.isArray(record.questions)) return null;

  const valid: LessonQuestion[] = [];
  const seen = new Set<string>();
  for (const item of record.questions) {
    const parsed = lessonQuestionSchema.safeParse(item);
    if (!parsed.success) continue;
    const hash = questionSourceHash(
      parsed.data.statement.trim(),
      parsed.data.alternatives.map((alternative) => ({ key: alternative.key, text: alternative.text })),
    );
    if (seen.has(hash)) continue;
    seen.add(hash);
    valid.push(parsed.data);
  }
  return valid.length ? valid : null;
}

async function callProviderFor(
  issue: {
    subjectSlug: string;
    prompt: string;
    deps: LessonGenerationDeps;
    label: string;
  },
): Promise<{ provider: QuestionProvider; model: string; questions: LessonQuestion[] }> {
  const resolution = resolveProvider(issue.subjectSlug);
  if (!resolution.configured && !issue.deps.generate) {
    throw new ApiError(503, "A geração por IA está temporariamente indisponível para esta matéria.");
  }

  const generate = issue.deps.generate ?? createQuestionGenerator({
    schema: lessonPayloadSchema,
    jsonSchema: lessonPayloadJsonSchema,
    label: "lesson-question-generation",
  });

  try {
    const questions = await generateWithRepair(
      generate,
      resolution.provider,
      resolution.model,
      issue.prompt,
      parseLessonQuestions,
      issue.label,
    );
    return { provider: resolution.provider, model: resolution.model, questions };
  } catch (error) {
    const fallback = resolveFallbackProvider();
    const canFallback =
      (isRateLimited(error) || isTransientProviderError(error)) &&
      fallback.provider !== resolution.provider &&
      (fallback.configured || Boolean(issue.deps.generate));
    if (!canFallback) providerUnavailable(error, resolution.provider);

    logger.warn("Provedor primário indisponível na geração por aula; acionando fallback", {
      from: resolution.provider,
      to: fallback.provider,
    });

    try {
      const questions = await generateWithRepair(
        generate,
        fallback.provider,
        fallback.model,
        issue.prompt,
        parseLessonQuestions,
        `${issue.label}-fallback`,
      );
      return { provider: fallback.provider, model: fallback.model, questions };
    } catch (fallbackError) {
      providerUnavailable(fallbackError, fallback.provider);
    }
  }
}

async function persistQuestions(input: {
  subjectId: string;
  moduleId: string | null;
  lessonId: string | null;
  origin: "lesson" | "module";
  generationKey: string;
  provider: string;
  model: string;
  questions: LessonQuestion[];
  topicIndex: TopicIndex;
}): Promise<number> {
  const sanitized = sanitizeQuestions(input.questions);
  if (!sanitized.length) return 0;

  const hashes = sanitized.map((question) =>
    questionSourceHash(
      question.statement.trim(),
      question.alternatives.map((alternative) => ({ key: alternative.key, text: alternative.text })),
    ),
  );
  const existing = await prisma.question.findMany({
    where: { sourceHash: { in: hashes } },
    select: { sourceHash: true },
  });
  const existingHashes = new Set(existing.map((row) => row.sourceHash));

  let created = 0;
  for (const [index, question] of sanitized.entries()) {
    const sourceHash = hashes[index]!;
    if (existingHashes.has(sourceHash)) continue;

    const topicId = await resolveTopicId(input.subjectId, question.topic, input.topicIndex);
    try {
      await prisma.question.create({
        data: {
          subjectId: input.subjectId,
          moduleId: input.moduleId,
          lessonId: input.lessonId,
          topicId,
          origin: input.origin,
          generationKey: input.generationKey,
          provider: input.provider,
          model: input.model,
          statement: question.statement.trim(),
          alternatives: JSON.stringify(question.alternatives),
          correctOption: question.correctOption,
          explanation: question.explanation.trim(),
          resolution: question.resolution.trim() || null,
          subtopic: question.subtopic.trim() || null,
          difficulty: question.difficulty,
          qualityScore: qualityScore(question),
          sourceHash,
          status: "approved",
        },
      });
      created += 1;
      existingHashes.add(sourceHash);
    } catch (error) {
      // Corrida com outra geração: a unique de sourceHash garante o dedupe.
      logger.warn("Questão descartada ao persistir (provável duplicata)", {
        sourceHash,
        lessonId: input.lessonId,
        moduleId: input.moduleId,
        error: error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200),
      });
    }
  }
  return created;
}

function transcriptTextFromBundle(bundle: Awaited<ReturnType<typeof getTranscriptBundle>>): string {
  const direct = bundle.transcript?.textFull?.trim();
  if (direct) return direct;
  return bundle.segments.map((segment) => segment.text).join(" ").trim();
}

/** Reúne transcrição + material (resumo, conceitos, fórmulas) de uma aula. */
async function collectLessonSource(lessonId: string): Promise<{
  subject: { id: string; name: string; slug: string };
  module: { id: string; name: string };
  lessonTitle: string;
  source: QuestionSourceMaterial;
  transcriptHash: string | null;
  topicIndex: TopicIndex;
}> {
  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    include: {
      module: {
        include: { subject: { select: { id: true, name: true, slug: true } } },
      },
    },
  });
  if (!lesson) throw new ApiError(404, "Aula não encontrada.");

  const bundle = await getTranscriptBundle(lessonId);
  if (bundle.transcript?.status !== "completed") {
    throw new ApiError(409, "A transcrição da aula ainda não foi concluída.");
  }
  if (bundle.material?.status !== "completed") {
    throw new ApiError(409, "O material da aula ainda não foi concluído.");
  }

  const material = readStoredMaterial(bundle.material);
  if (!material) throw new ApiError(409, "O material da aula não tem conteúdo suficiente.");

  const topicIndex = await topicIndexFor(lesson.module.subject.id);
  const summaryTopics = flattenSummaryTopics(material);
  const transcriptText = transcriptTextFromBundle(bundle);

  const source: QuestionSourceMaterial = {
    mode: "lesson",
    subjectName: lesson.module.subject.name,
    moduleName: lesson.module.name,
    lessonTitle: lesson.title,
    transcriptText,
    summaryOverview: material.summary.overview ?? "",
    summaryTopics,
    concepts: material.concepts.slice(0, 40).map((concept) => ({
      term: concept.term,
      definition: concept.definition,
    })),
    formulas: material.formulas.slice(0, 24).map((formula) => ({
      name: formula.name,
      expression: formula.expression,
      whenToUse: formula.whenToUse,
    })),
    examPoints: material.examPoints.slice(0, 40).map((point) => point.text),
    knownTopics: Array.from(
      new Set([...topicIndex.names, ...summaryTopics.map((topic) => topic.title)]),
    ).slice(0, 80),
    count: env.LESSON_QUESTION_COUNT,
  };

  return {
    subject: lesson.module.subject,
    module: { id: lesson.module.id, name: lesson.module.name },
    lessonTitle: lesson.title,
    source,
    transcriptHash: bundle.material.transcriptHash ?? null,
    topicIndex,
  };
}

/**
 * Gera e armazena as questões de uma aula concluída. Idempotente por aula:
 * questões repetidas são descartadas pela unique de `sourceHash`.
 */
export async function generateLessonQuestions(
  lessonId: string,
  deps: LessonGenerationDeps = {},
): Promise<GenerateLessonResult> {
  const collected = await collectLessonSource(lessonId);
  const prompt = buildSourceQuestionPrompt(collected.source);
  const sourceHash = collected.transcriptHash ?? hashSource(prompt);

  const generated = await callProviderFor({
    subjectSlug: collected.subject.slug,
    prompt,
    deps,
    label: "lesson-question-generation",
  });

  const created = await persistQuestions({
    subjectId: collected.subject.id,
    moduleId: collected.module.id,
    lessonId,
    origin: "lesson",
    generationKey: `lesson:${lessonId}:${sourceHash}`,
    provider: generated.provider,
    model: generated.model,
    questions: generated.questions,
    topicIndex: collected.topicIndex,
  });

  logger.info("Questões geradas a partir da aula", {
    lessonId,
    moduleId: collected.module.id,
    provider: generated.provider,
    model: generated.model,
    requested: collected.source.count,
    created,
  });

  return {
    created,
    requested: collected.source.count,
    provider: generated.provider,
    model: generated.model,
    sourceHash,
  };
}

type MaterialSlice = {
  overview: string;
  topics: QuestionSourceMaterial["summaryTopics"];
  concepts: QuestionSourceMaterial["concepts"];
  formulas: QuestionSourceMaterial["formulas"];
  examPoints: string[];
};

function sliceFromStored(material: StoredMaterial | null): MaterialSlice | null {
  if (!material) return null;
  return {
    overview: material.summary?.overview ?? "",
    topics: flattenSummaryTopics(material),
    concepts: material.concepts.map((concept) => ({ term: concept.term, definition: concept.definition })),
    formulas: material.formulas.map((formula) => ({
      name: formula.name,
      expression: formula.expression,
      whenToUse: formula.whenToUse,
    })),
    examPoints: material.examPoints.map((point) => point.text),
  };
}

function sliceFromModuleMaterial(row: {
  summaryJson: string | null;
  conceptsJson: string | null;
  formulasJson: string | null;
  examPointsJson: string | null;
}): MaterialSlice | null {
  const summary = parseJsonColumn<StoredMaterial["summary"]>(row.summaryJson);
  const concepts = parseJsonColumn<StoredMaterial["concepts"]>(row.conceptsJson) ?? [];
  const formulas = parseJsonColumn<StoredMaterial["formulas"]>(row.formulasJson) ?? [];
  const examPoints = parseJsonColumn<StoredMaterial["examPoints"]>(row.examPointsJson) ?? [];
  if (!summary && !concepts.length && !formulas.length && !examPoints.length) return null;

  return {
    overview: summary?.overview ?? "",
    topics: summary?.topics ? flattenTopics(summary.topics) : [],
    concepts: concepts.map((concept) => ({ term: concept.term, definition: concept.definition })),
    formulas: formulas.map((formula) => ({
      name: formula.name,
      expression: formula.expression,
      whenToUse: formula.whenToUse,
    })),
    examPoints: examPoints.map((point) => point.text),
  };
}

function aggregateModuleMaterial(slices: Array<MaterialSlice | null>) {
  const topics: QuestionSourceMaterial["summaryTopics"] = [];
  const concepts: QuestionSourceMaterial["concepts"] = [];
  const formulas: QuestionSourceMaterial["formulas"] = [];
  const examPoints: string[] = [];
  const overviews: string[] = [];

  for (const material of slices) {
    if (!material) continue;
    if (material.overview) overviews.push(material.overview);
    topics.push(...material.topics);
    concepts.push(...material.concepts);
    formulas.push(...material.formulas);
    examPoints.push(...material.examPoints);
  }

  return {
    overview: clip(overviews.join("\n\n"), 6_000),
    topics: topics.slice(0, 60),
    concepts: concepts.slice(0, 60),
    formulas: formulas.slice(0, 40),
    examPoints: examPoints.slice(0, 80),
  };
}

/** Gera questões de cobertura para um módulo quando faltam itens no banco. */
export async function generateModuleQuestions(
  moduleId: string,
  count: number,
  deps: LessonGenerationDeps = {},
): Promise<GenerateLessonResult> {
  const module = await prisma.module.findUnique({
    where: { id: moduleId },
    include: {
      subject: { select: { id: true, name: true, slug: true } },
      lessons: { orderBy: [{ position: "asc" }], select: { id: true, title: true } },
    },
  });
  if (!module) throw new ApiError(404, "Módulo não encontrado.");

  const [moduleMaterial, lessonMaterials, transcripts] = await Promise.all([
    prisma.moduleStudyMaterial.findUnique({ where: { moduleId } }),
    prisma.lessonStudyMaterial.findMany({
      where: { lessonId: { in: module.lessons.map((lesson) => lesson.id) }, status: "completed" },
      orderBy: { updatedAt: "desc" },
      take: 20,
    }),
    prisma.lessonTranscript.findMany({
      where: { lessonId: { in: module.lessons.map((lesson) => lesson.id) }, status: "completed" },
      select: { lessonId: true, textFull: true },
      orderBy: { updatedAt: "desc" },
      take: 20,
    }),
  ]);

  const materials = lessonMaterials.map((row) => sliceFromStored(readStoredMaterial(row)));
  const moduleSlice = moduleMaterial ? sliceFromModuleMaterial(moduleMaterial) : null;
  const aggregated = aggregateModuleMaterial([moduleSlice, ...materials]);

  const transcriptText = clip(
    transcripts
      .map((transcript) => transcript.textFull ?? "")
      .filter(Boolean)
      .join("\n\n"),
    14_000,
  );

  if (!aggregated.topics.length && !aggregated.concepts.length && !transcriptText) {
    throw new ApiError(
      409,
      "Ainda não há conteúdo consolidado suficiente neste módulo. Conclua as videoaulas para gerar questões.",
    );
  }

  const topicIndex = await topicIndexFor(module.subject.id);
  const topicCounts = await prisma.question.groupBy({
    by: ["topicId"],
    where: {
      moduleId: module.id,
      status: "approved",
      difficulty: { in: ["medio", "dificil"] },
      correctOption: { not: null },
    },
    _count: { _all: true },
  });
  const coverageGaps = topicCounts
    .map((row) => ({
      topic: row.topicId ? topicIndex.byId.get(row.topicId) ?? "" : "",
      count: row._count._all,
    }))
    .filter((gap) => gap.topic)
    .sort((left, right) => left.count - right.count);

  const source: QuestionSourceMaterial = {
    mode: "module",
    subjectName: module.subject.name,
    moduleName: module.name,
    lessonTitle: module.name,
    transcriptText,
    summaryOverview: aggregated.overview,
    summaryTopics: aggregated.topics,
    concepts: aggregated.concepts,
    formulas: aggregated.formulas,
    examPoints: aggregated.examPoints,
    knownTopics: Array.from(
      new Set([...topicIndex.names, ...aggregated.topics.map((topic) => topic.title)]),
    ).slice(0, 80),
    coverageGaps,
    count,
  };

  const prompt = buildSourceQuestionPrompt(source);
  const generated = await callProviderFor({
    subjectSlug: module.subject.slug,
    prompt,
    deps,
    label: "module-question-fill",
  });

  const sourceHash = hashSource(prompt);
  const created = await persistQuestions({
    subjectId: module.subject.id,
    moduleId: module.id,
    lessonId: null,
    origin: "module",
    generationKey: `module:${module.id}:${sourceHash}`,
    provider: generated.provider,
    model: generated.model,
    questions: generated.questions.slice(0, count),
    topicIndex,
  });

  logger.info("Questões de cobertura geradas para o módulo", {
    moduleId: module.id,
    provider: generated.provider,
    model: generated.model,
    requested: count,
    created,
  });

  return { created, requested: count, provider: generated.provider, model: generated.model, sourceHash };
}
