import { GeminiError, generateGeminiJson } from "./gemini";
import {
  MATERIAL_PIPELINE_VERSION,
  aiMaterialSchema,
  analysisSchema,
  normalizeKey,
  slugId,
  type AiMaterial,
  type AnalysisTopic,
  type LessonAnalysis,
  type MaterialContext,
  type MaterialMeta,
  type ReviewItem,
  type StoredMaterial,
  type StudyConcept,
  type StudyExamPoint,
  type StudyFlashcard,
  type StudyFormula,
  type StudyMaterial,
  type StudyReview,
  type SummaryTopic,
  type TimeRef,
} from "./material-schema";
import { buildMindMap } from "./mind-map";
import { toLatex } from "@/lib/math/latex";
import { buildAnalysisPrompt, buildContinueMaterialPrompt, buildMaterialPrompt, buildTimedTranscript } from "./prompts";
import {
  computeTranscriptHash,
  coverageFromSegments,
  coverageTotal,
  mergeRanges,
  resolveTimeRef,
  type RawTime,
  type TimestampSegment,
} from "./timestamps";

export const ANALYSIS_CHUNK_CHARS = 18_000;
export const MAX_MATERIAL_TRANSCRIPT_CHARS = 180_000;

export type PipelineOptions = {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
  fetchImpl?: typeof fetch;
};

export type PipelineResult = {
  material: StoredMaterial;
  analysis: LessonAnalysis;
  analyzedChunks: number;
};

function trimList(values: string[], max = 24): string[] {
  return values.map((value) => value.trim()).filter(Boolean).slice(0, max);
}

function mergeTimeRange(
  a: { startSec?: number | null; endSec?: number | null } | undefined,
  b: { startSec?: number | null; endSec?: number | null } | undefined,
) {
  const startValues = [a?.startSec, b?.startSec].filter((value): value is number => typeof value === "number");
  const endValues = [a?.endSec, b?.endSec].filter((value): value is number => typeof value === "number");
  return {
    startSec: startValues.length ? Math.min(...startValues) : undefined,
    endSec: endValues.length ? Math.max(...endValues) : undefined,
  };
}

function mergeTopics(target: AnalysisTopic, incoming: AnalysisTopic): void {
  if (!target.summary && incoming.summary) target.summary = incoming.summary;
  const range = mergeTimeRange(target, incoming);
  target.startSec = range.startSec;
  target.endSec = range.endSec;

  const mergeList = <T>(
    current: T[],
    next: T[],
    key: (item: T) => string,
    combine: (a: T, b: T) => T = (a) => a,
  ) => {
    const map = new Map(current.map((item) => [key(item), item]));
    for (const item of next) {
      const itemKey = key(item);
      if (!itemKey) continue;
      const existing = map.get(itemKey);
      map.set(itemKey, existing ? combine(existing, item) : item);
    }
    return Array.from(map.values());
  };

  target.subtopics = mergeList(
    target.subtopics,
    incoming.subtopics,
    (item) => normalizeKey(item.title),
    (a, b) => ({ ...a, summary: a.summary || b.summary, ...mergeTimeRange(a, b) }),
  );
  target.definitions = mergeList(
    target.definitions,
    incoming.definitions,
    (item) => normalizeKey(item.term),
    (a, b) => ({ ...a, definition: a.definition || b.definition, ...mergeTimeRange(a, b) }),
  );
  target.examples = mergeList(
    target.examples,
    incoming.examples,
    (item) => normalizeKey(item.description).slice(0, 120),
    (a, b) => ({ ...a, ...mergeTimeRange(a, b) }),
  );
  target.formulas = mergeList(
    target.formulas,
    incoming.formulas,
    (item) => normalizeKey(item.expression) || normalizeKey(item.name),
    (a, b) => ({ ...a, name: a.name || b.name, ...mergeTimeRange(a, b) }),
  );
  target.emphasis = mergeList(
    target.emphasis,
    incoming.emphasis,
    (item) => normalizeKey(item.note).slice(0, 120),
    (a, b) => ({ ...a, ...mergeTimeRange(a, b) }),
  );
}

export function mergeAnalyses(parts: LessonAnalysis[]): LessonAnalysis {
  const result: LessonAnalysis = { subject: "", overview: "", topics: [], warnings: [] };
  const topics = new Map<string, AnalysisTopic>();
  const warnings = new Set<string>();

  for (const part of parts) {
    if (!result.subject && part.subject) result.subject = part.subject;
    if (part.overview) {
      const phrase = part.overview.trim();
      if (result.overview && !normalizeKey(result.overview).includes(normalizeKey(phrase).slice(0, 40))) {
        result.overview = `${result.overview} ${phrase}`.slice(0, 1200);
      } else if (!result.overview) {
        result.overview = phrase;
      }
    }
    for (const warning of part.warnings) warnings.add(warning);
    for (const topic of part.topics) {
      const key = normalizeKey(topic.title) || slugId("topic", topic.title, topics.size);
      const existing = topics.get(key);
      if (existing) mergeTopics(existing, topic);
      else topics.set(key, { ...topic });
    }
  }

  result.topics = Array.from(topics.values()).sort((a, b) => {
    const aStart = a.startSec ?? Number.POSITIVE_INFINITY;
    const bStart = b.startSec ?? Number.POSITIVE_INFINITY;
    return aStart - bStart;
  });
  result.warnings = Array.from(warnings);
  return result;
}

function chunkSegments(segments: TimestampSegment[], maxChars: number): TimestampSegment[][] {
  if (!segments.length) return [];
  const chunks: TimestampSegment[][] = [];
  let current: TimestampSegment[] = [];
  let size = 0;

  for (const segment of segments) {
    const lineLength = segment.text.length + 24;
    if (current.length > 0 && size + lineLength > maxChars) {
      chunks.push(current);
      // Repete o último segmento para preservar a continuidade do assunto.
      current = [current[current.length - 1]];
      size = current[0].text.length + 24;
    }
    current.push(segment);
    size += lineLength;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

function chunkText(text: string, maxChars: number): string[] {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return [trimmed];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < trimmed.length) {
    let end = Math.min(trimmed.length, cursor + maxChars);
    if (end < trimmed.length) {
      const breakpoint = Math.max(
        trimmed.lastIndexOf("\n", end),
        trimmed.lastIndexOf(". ", end),
        trimmed.lastIndexOf("! ", end),
        trimmed.lastIndexOf("? ", end),
      );
      if (breakpoint > cursor + maxChars * 0.6) end = breakpoint + 1;
    }
    chunks.push(trimmed.slice(cursor, end).trim());
    cursor = end;
  }
  return chunks.filter(Boolean);
}

export async function analyzeLesson(
  context: MaterialContext,
  options: PipelineOptions = {},
): Promise<{ analysis: LessonAnalysis; analyzedChunks: number }> {
  const segments = context.segments as TimestampSegment[];
  const parts: LessonAnalysis[] = [];

  if (segments.length) {
    const chunks = chunkSegments(segments, ANALYSIS_CHUNK_CHARS);
    for (let index = 0; index < chunks.length; index += 1) {
      const prompt = buildAnalysisPrompt({
        lessonTitle: context.lessonTitle,
        timedTranscript: buildTimedTranscript(chunks[index]),
        part: chunks.length > 1 ? { index: index + 1, total: chunks.length } : undefined,
      });
      try {
        parts.push(
          await generateGeminiJson({
            prompt,
            schema: analysisSchema,
            apiKey: options.apiKey,
            model: options.model,
            timeoutMs: options.timeoutMs,
            maxOutputTokens: options.maxOutputTokens ?? 8192,
            temperature: 0.1,
            fetchImpl: options.fetchImpl,
            label: `analise-${index + 1}`,
          }),
        );
      } catch (error) {
        parts.push({
          subject: "",
          overview: "",
          topics: [],
          warnings: [
            `Não foi possível analisar a parte ${index + 1} de ${chunks.length} da transcrição.`,
          ],
        });
      }
    }
  } else {
    const chunks = chunkText(context.transcriptText, ANALYSIS_CHUNK_CHARS);
    for (let index = 0; index < chunks.length; index += 1) {
      const prompt = buildAnalysisPrompt({
        lessonTitle: context.lessonTitle,
        timedTranscript: chunks[index],
        part: chunks.length > 1 ? { index: index + 1, total: chunks.length } : undefined,
      });
      try {
        parts.push(
          await generateGeminiJson({
            prompt,
            schema: analysisSchema,
            apiKey: options.apiKey,
            model: options.model,
            timeoutMs: options.timeoutMs,
            maxOutputTokens: options.maxOutputTokens ?? 8192,
            temperature: 0.1,
            fetchImpl: options.fetchImpl,
            label: `analise-texto-${index + 1}`,
          }),
        );
      } catch (error) {
        parts.push({
          subject: "",
          overview: "",
          topics: [],
          warnings: [`Não foi possível analisar a parte ${index + 1} da transcrição.`],
        });
      }
    }
  }

  const analysis = mergeAnalyses(parts);
  if (!analysis.topics.length && !analysis.overview.trim()) {
    throw new GeminiError(
      "A análise não identificou assuntos na transcrição desta aula. O material não foi gerado.",
      "invalid",
      422,
    );
  }
  return { analysis, analyzedChunks: parts.length };
}

type NormalizeContext = {
  context: MaterialContext;
  analysis: LessonAnalysis;
  transcriptTruncated: boolean;
  analyzedChunks: number;
  transcriptHash: string;
};

function resolveProvenance(
  raw: string | undefined,
  time: TimeRef | null,
  hasSegments: boolean,
  warnings: Set<string>,
): "lesson" | "ai_complement" | "exam_complement" {
  const value = raw === "lesson" || raw === "exam_complement" || raw === "ai_complement" ? raw : "lesson";
  if (value === "lesson" && hasSegments && !time) {
    warnings.add(
      "Alguns itens sem horário confiável na transcrição foram marcados como complemento da IA para não atribuir ao professor algo que não foi localizado.",
    );
    return "ai_complement";
  }
  return value;
}

/**
 * Quando um exemplo/relação não tem horário próprio, herda o intervalo do
 * tópico/conceito que o contém. É uma referência real (o assunto estava sendo
 * explicado naquele intervalo), mas fica marcada como aproximada.
 */
function inheritTime(parent: TimeRef | null): TimeRef | null {
  return parent ? { ...parent, approximate: true } : null;
}

function normalizeSummaryTopics(
  topics: AiMaterial["summary"]["topics"],
  ctx: NormalizeContext,
  warnings: Set<string>,
  counter: { value: number },
): SummaryTopic[] {
  return topics.map((topic, index) => {
    const id = slugId("topico", topic.title, counter.value + index);
    counter.value += 1;
    const time = resolveTimeRef({
      raw: topic.time as RawTime,
      segments: ctx.context.segments as TimestampSegment[],
      lessonDurationSec: ctx.context.lessonDurationSec,
    });
    const provenance = resolveProvenance(
      topic.provenance,
      time,
      Boolean(ctx.context.segments.length),
      warnings,
    );
    return {
      id,
      title: topic.title,
      explanation: topic.explanation,
      keyIdea: topic.keyIdea ?? "",
      characteristics: trimList(topic.characteristics),
      classifications: trimList(topic.classifications),
      rules: trimList(topic.rules),
      examples: (topic.examples ?? []).slice(0, 12).map((example) => {
        const explicitTime = resolveTimeRef({
          raw: example.time as RawTime,
          segments: ctx.context.segments as TimestampSegment[],
          lessonDurationSec: ctx.context.lessonDurationSec,
        });
        const exampleTime = explicitTime ?? inheritTime(time);
        return {
          description: example.description,
          provenance: resolveProvenance(
            example.provenance ?? "lesson",
            exampleTime,
            Boolean(ctx.context.segments.length),
            warnings,
          ),
          time: exampleTime,
        };
      }),
      applications: trimList(topic.applications),
      relations: (topic.relations ?? []).slice(0, 12).map((relation) => {
        const relationTime = resolveTimeRef({
          raw: relation.time as RawTime,
          segments: ctx.context.segments as TimestampSegment[],
          lessonDurationSec: ctx.context.lessonDurationSec,
        });
        return {
          term: relation.term,
          description: relation.description,
          time: relationTime ?? inheritTime(time),
        };
      }),
      time,
      provenance,
      children: normalizeSummaryTopics(topic.children ?? [], ctx, warnings, counter),
    };
  });
}

function dedupeBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const itemKey = key(item);
    if (!itemKey || seen.has(itemKey)) continue;
    seen.add(itemKey);
    result.push(item);
  }
  return result;
}

function sanitizeExamText(text: string): string {
  const cleaned = text
    .replace(/\b(vai|vão|irá|irão)\s+cair\s+(na|em)\s+prova\b/gi, "é importante revisar")
    .replace(/\bcertamente\s+(vai\s+)?cair\b/gi, "é importante revisar")
    .replace(/^(o\s+)?professor\s+(enfatiza|destaca|ressalta|reforça|lembra)\s+que\s+/i, "")
    .replace(/^(ressaltar|enfatizar|destacar|lembrar|reforçar)\s+que\s+/i, "")
    .trim();
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : cleaned;
}

/** Normaliza a expressão para reconhecer "A = 6a²" e "6a^2" como a mesma fórmula. */
function formulaKey(expression: string, name = ""): string {
  const compact = expression
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/[{}]/g, "")
    .replace(/\\left|\\right/g, "")
    .replace(/\s+/g, "")
    .trim();
  const rightSide = compact.includes("=") ? compact.split("=").slice(1).join("=").trim() : compact;
  return rightSide || normalizeKey(name).replace(/\s+/g, "");
}

function reviewItems(
  items: { text: string; time?: { startSec?: number | null; endSec?: number | null } | null }[],
  ctx: NormalizeContext,
  prefix: string,
): ReviewItem[] {
  return items.slice(0, 30).map((item, index) => ({
    id: `${prefix}-${index}`,
    text: item.text,
    time: resolveTimeRef({
      raw: item.time as RawTime,
      segments: ctx.context.segments as TimestampSegment[],
      lessonDurationSec: ctx.context.lessonDurationSec,
    }),
  }));
}

function buildReview(
  review: AiMaterial["review"],
  examPoints: StudyExamPoint[],
  summaryOverview: string,
  ctx: NormalizeContext,
): StudyReview {
  const normalized: StudyReview = {
    keyPoints: reviewItems(review.keyPoints ?? [], ctx, "revisao-ponto"),
    mustKnowConcepts: reviewItems(review.mustKnowConcepts ?? [], ctx, "revisao-conceito"),
    essentialFormulas: reviewItems(review.essentialFormulas ?? [], ctx, "revisao-formula"),
    relations: reviewItems(review.relations ?? [], ctx, "revisao-relacao"),
    finalSynthesis: review.finalSynthesis?.trim() ?? "",
  };

  if (!normalized.keyPoints.length && examPoints.length) {
    normalized.keyPoints = examPoints.slice(0, 8).map((point, index) => ({
      id: `revisao-derivada-${index}`,
      text: point.text,
      time: point.time,
    }));
  }
  if (!normalized.finalSynthesis) {
    const firstTopic = examPoints[0]?.text ?? summaryOverview;
    normalized.finalSynthesis = firstTopic.slice(0, 420);
  }
  return normalized;
}

function mergeAnalysisFormulas(
  formulas: StudyFormula[],
  analysis: LessonAnalysis,
  ctx: NormalizeContext,
): StudyFormula[] {
  const existing = new Set(formulas.map((formula) => formulaKey(formula.expression, formula.name)));
  const merged = [...formulas];
  let counter = merged.length;
  for (const topic of analysis.topics) {
    for (const mention of topic.formulas) {
      const key = formulaKey(mention.expression, mention.name);
      if (!key || existing.has(key)) continue;
      existing.add(key);
      const time = resolveTimeRef({
        raw: { startSec: mention.startSec, endSec: mention.endSec },
        segments: ctx.context.segments as TimestampSegment[],
        lessonDurationSec: ctx.context.lessonDurationSec,
      });
      merged.push({
        id: slugId("formula", mention.name, counter++),
        name: mention.name,
        expression: toLatex(mention.expression),
        variables: [],
        whenToUse: topic.summary,
        unitNotes: "",
        lessonExample: "",
        interpretation: "",
        derivation: [],
        complement: "",
        examComplement: "",
        time,
        provenance: time || !ctx.context.segments.length ? "lesson" : "ai_complement",
      });
    }
  }
  return merged;
}

function mergeAnalysisConcepts(
  concepts: StudyConcept[],
  analysis: LessonAnalysis,
  ctx: NormalizeContext,
): StudyConcept[] {
  const existing = new Set(concepts.map((concept) => normalizeKey(concept.term)));
  const merged = [...concepts];
  let counter = merged.length;
  for (const topic of analysis.topics) {
    for (const definition of topic.definitions) {
      const key = normalizeKey(definition.term);
      if (!key || existing.has(key)) continue;
      existing.add(key);
      const time = resolveTimeRef({
        raw: { startSec: definition.startSec, endSec: definition.endSec },
        segments: ctx.context.segments as TimestampSegment[],
        lessonDurationSec: ctx.context.lessonDurationSec,
      });
      merged.push({
        id: slugId("conceito", definition.term, counter++),
        term: definition.term,
        definition: definition.definition || topic.summary,
        explanation: "",
        characteristics: [],
        classifications: [],
        examples: [],
        relations: [],
        complement: "",
        examComplement: "",
        time,
        provenance: time || !ctx.context.segments.length ? "lesson" : "ai_complement",
      });
    }
  }
  return merged;
}

function mergeAnalysisExamPoints(
  points: StudyExamPoint[],
  analysis: LessonAnalysis,
  ctx: NormalizeContext,
): StudyExamPoint[] {
  const existing = new Set(points.map((point) => normalizeKey(point.text)));
  const merged = [...points];
  let counter = merged.length;
  for (const topic of analysis.topics) {
    for (const emphasis of topic.emphasis) {
      const key = normalizeKey(emphasis.note);
      if (!key || existing.has(key)) continue;
      existing.add(key);
      const time = resolveTimeRef({
        raw: { startSec: emphasis.startSec, endSec: emphasis.endSec },
        segments: ctx.context.segments as TimestampSegment[],
        lessonDurationSec: ctx.context.lessonDurationSec,
      });
      merged.push({
        id: slugId("prova", emphasis.note, counter++),
        text: sanitizeExamText(emphasis.note),
        category: "enfase",
        emphasis: "alta",
        time,
        provenance: time || !ctx.context.segments.length ? "lesson" : "ai_complement",
      });
    }
  }
  return merged;
}

export function normalizeMaterial(ai: AiMaterial, ctx: NormalizeContext): StoredMaterial {
  const warnings = new Set<string>(ai.warnings ?? []);
  for (const warning of ctx.analysis.warnings) warnings.add(warning);

  const counter = { value: 0 };
  const topics = normalizeSummaryTopics(ai.summary.topics, ctx, warnings, counter);

  let concepts: StudyConcept[] = (ai.concepts ?? []).slice(0, 80).map((concept, index) => {
    const time = resolveTimeRef({
      raw: concept.time as RawTime,
      segments: ctx.context.segments as TimestampSegment[],
      lessonDurationSec: ctx.context.lessonDurationSec,
    });
    return {
      id: slugId("conceito", concept.term, index),
      term: concept.term,
      definition: concept.definition,
      explanation: concept.explanation,
      characteristics: trimList(concept.characteristics),
      classifications: trimList(concept.classifications),
      examples: (concept.examples ?? []).slice(0, 10).map((example) => {
        const explicitTime = resolveTimeRef({
          raw: example.time as RawTime,
          segments: ctx.context.segments as TimestampSegment[],
          lessonDurationSec: ctx.context.lessonDurationSec,
        });
        const exampleTime = explicitTime ?? inheritTime(time);
        return {
          description: example.description,
          provenance: resolveProvenance(
            example.provenance ?? "lesson",
            exampleTime,
            Boolean(ctx.context.segments.length),
            warnings,
          ),
          time: exampleTime,
        };
      }),
      relations: (concept.relations ?? []).slice(0, 10).map((relation) => {
        const relationTime = resolveTimeRef({
          raw: relation.time as RawTime,
          segments: ctx.context.segments as TimestampSegment[],
          lessonDurationSec: ctx.context.lessonDurationSec,
        });
        return {
          term: relation.term,
          description: relation.description,
          time: relationTime ?? inheritTime(time),
        };
      }),
      complement: concept.complement,
      examComplement: concept.examComplement,
      time,
      provenance: resolveProvenance(
        concept.provenance,
        time,
        Boolean(ctx.context.segments.length),
        warnings,
      ),
    };
  });
  concepts = dedupeBy(concepts, (concept) => normalizeKey(concept.term));
  concepts = mergeAnalysisConcepts(concepts, ctx.analysis, ctx).slice(0, 100);

  let formulas: StudyFormula[] = (ai.formulas ?? []).slice(0, 60).map((formula, index) => {
    const time = resolveTimeRef({
      raw: formula.time as RawTime,
      segments: ctx.context.segments as TimestampSegment[],
      lessonDurationSec: ctx.context.lessonDurationSec,
    });
    return {
      id: slugId("formula", formula.name, index),
      name: formula.name,
      expression: toLatex(formula.expression),
      variables: (formula.variables ?? []).slice(0, 20).map((variable) => ({
        symbol: toLatex(variable.symbol),
        meaning: variable.meaning,
        unit: variable.unit ? toLatex(variable.unit) : "",
      })),
      whenToUse: formula.whenToUse,
      unitNotes: formula.unitNotes,
      lessonExample: formula.lessonExample,
      interpretation: formula.interpretation,
      derivation: trimList(formula.derivation, 12),
      complement: formula.complement,
      examComplement: formula.examComplement,
      time,
      provenance: resolveProvenance(
        formula.provenance,
        time,
        Boolean(ctx.context.segments.length),
        warnings,
      ),
    };
  });
  formulas = dedupeBy(formulas, (formula) => formulaKey(formula.expression, formula.name));
  formulas = mergeAnalysisFormulas(formulas, ctx.analysis, ctx).slice(0, 80);

  let examPoints: StudyExamPoint[] = (ai.examPoints ?? []).slice(0, 60).map((point, index) => {
    const time = resolveTimeRef({
      raw: point.time as RawTime,
      segments: ctx.context.segments as TimestampSegment[],
      lessonDurationSec: ctx.context.lessonDurationSec,
    });
    return {
      id: slugId("prova", point.text, index),
      text: sanitizeExamText(point.text),
      category: point.category,
      emphasis: point.emphasis,
      time,
      provenance: resolveProvenance(
        point.provenance,
        time,
        Boolean(ctx.context.segments.length),
        warnings,
      ),
    };
  });
  examPoints = dedupeBy(examPoints, (point) => normalizeKey(point.text));
  examPoints = mergeAnalysisExamPoints(examPoints, ctx.analysis, ctx).slice(0, 80);

  let flashcards: StudyFlashcard[] = (ai.flashcards ?? []).slice(0, 60).map((card, index) => {
    const time = resolveTimeRef({
      raw: card.time as RawTime,
      segments: ctx.context.segments as TimestampSegment[],
      lessonDurationSec: ctx.context.lessonDurationSec,
    });
    return {
      id: slugId("cartao", card.front, index),
      front: card.front,
      back: card.back,
      hint: card.hint,
      tags: trimList(card.tags, 8),
      time,
      provenance: resolveProvenance(
        card.provenance,
        time,
        Boolean(ctx.context.segments.length),
        warnings,
      ),
    };
  });
  flashcards = dedupeBy(flashcards, (card) => normalizeKey(card.front));

  const review = buildReview(ai.review, examPoints, ai.summary.overview, ctx);

  const mindMap = buildMindMap({
    lessonTitle: ctx.context.lessonTitle,
    overview: ai.summary.overview,
    topics,
    concepts,
    formulas,
  });

  const segments = ctx.context.segments as TimestampSegment[];
  if (!segments.length) {
    warnings.add(
      "Esta transcrição não possui marcações de tempo confiáveis. Os botões de navegação para o vídeo foram omitidos.",
    );
  } else {
    const coverage = coverageFromSegments(segments);
    const covered = coverage.reduce((total, range) => total + Math.max(0, range.end - range.start), 0);
    const duration = ctx.context.lessonDurationSec ?? 0;
    if (duration > 0 && covered < duration * 0.6) {
      const ratio = Math.round((covered / duration) * 100);
      warnings.add(`A transcrição cobre aproximadamente ${ratio}% da duração da videoaula.`);
    }
  }
  if (ctx.transcriptTruncated) {
    warnings.add(
      "A transcrição é extensa; a análise cobriu toda a aula, mas a etapa de produção recebeu um recorte do texto para respeitar o limite de contexto.",
    );
  }

  const meta: MaterialMeta = {
    pipelineVersion: MATERIAL_PIPELINE_VERSION,
    transcriptHash: ctx.transcriptHash,
    transcriptChars: ctx.context.transcriptText.length,
    segmentCount: ctx.context.segments.length,
    analyzedChunks: ctx.analyzedChunks,
    coverage: coverageFromSegments(ctx.context.segments as TimestampSegment[]),
    warnings: Array.from(warnings).slice(0, 20),
    generatedAt: new Date().toISOString(),
  };

  return {
    summary: { overview: ai.summary.overview, topics },
    concepts,
    formulas,
    examPoints,
    mindMap,
    review,
    flashcards,
    meta,
  };
}

function capTranscript(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  const slice = text.slice(0, maxChars);
  const lastBreak = Math.max(slice.lastIndexOf("\n"), slice.lastIndexOf(". "));
  return { text: lastBreak > maxChars * 0.7 ? slice.slice(0, lastBreak + 1) : slice, truncated: true };
}

// ── Complemento incremental ("Continuar resumo") ─────────────────────────────
// A regra é sempre preservar o que já existe e apenas acrescentar o que é novo.
// Nada de sobrescrever: os itens antigos mantêm id, texto e timestamps; quando
// o novo trecho aprofunda um item existente, os campos são fundidos.

type StudyExampleItem = SummaryTopic["examples"][number];
type StudyRelationItem = SummaryTopic["relations"][number];

function mergeStringList(current: string[], incoming: string[]): string[] {
  const seen = new Set(current.map((item) => normalizeKey(item)).filter(Boolean));
  const result = [...current];
  for (const item of incoming) {
    const key = normalizeKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

/** Acrescenta o texto novo sem repetir o que já está contido no anterior. */
function mergeTextValue(current: string, incoming: string): string {
  const base = current.trim();
  const next = incoming.trim();
  if (!next) return base;
  if (!base) return next;
  const baseKey = normalizeKey(base);
  const nextKey = normalizeKey(next);
  if (!nextKey || baseKey.includes(nextKey)) return base;
  if (nextKey.includes(baseKey)) return next;
  return `${base}\n\n${next}`;
}

function mergeProvenance(a: SummaryTopic["provenance"], b: SummaryTopic["provenance"]): SummaryTopic["provenance"] {
  return a === "lesson" || b === "lesson" ? "lesson" : a;
}

function mergeTimeRefs(a: TimeRef | null, b: TimeRef | null): TimeRef | null {
  if (!a) return b;
  if (!b) return a;
  const ends = [a.endSec, b.endSec].filter((value): value is number => typeof value === "number");
  return {
    startSec: Math.min(a.startSec, b.startSec),
    endSec: ends.length ? Math.max(...ends) : null,
    sourceSegmentIds: Array.from(new Set([...a.sourceSegmentIds, ...b.sourceSegmentIds])),
    approximate: a.approximate && b.approximate,
  };
}

function mergeExamples(current: StudyExampleItem[], incoming: StudyExampleItem[]): StudyExampleItem[] {
  const seen = new Set(current.map((item) => normalizeKey(item.description)).filter(Boolean));
  const result = [...current];
  for (const example of incoming) {
    const key = normalizeKey(example.description);
    if (!key) continue;
    const existing = result.find((item) => normalizeKey(item.description) === key);
    if (existing) {
      existing.provenance = mergeProvenance(existing.provenance, example.provenance);
      existing.time = mergeTimeRefs(existing.time, example.time);
      continue;
    }
    seen.add(key);
    result.push(example);
  }
  return result;
}

function mergeRelations(current: StudyRelationItem[], incoming: StudyRelationItem[]): StudyRelationItem[] {
  const result = [...current];
  for (const relation of incoming) {
    const key = normalizeKey(`${relation.term} ${relation.description}`);
    if (!key) continue;
    const existing = result.find((item) => normalizeKey(`${item.term} ${item.description}`) === key);
    if (existing) {
      existing.time = mergeTimeRefs(existing.time, relation.time);
      continue;
    }
    result.push(relation);
  }
  return result;
}

function mergeTopicValues(existing: SummaryTopic, incoming: SummaryTopic): SummaryTopic {
  return {
    ...existing,
    explanation: mergeTextValue(existing.explanation, incoming.explanation),
    keyIdea: existing.keyIdea || incoming.keyIdea,
    characteristics: mergeStringList(existing.characteristics, incoming.characteristics),
    classifications: mergeStringList(existing.classifications, incoming.classifications),
    rules: mergeStringList(existing.rules, incoming.rules),
    examples: mergeExamples(existing.examples, incoming.examples),
    applications: mergeStringList(existing.applications, incoming.applications),
    relations: mergeRelations(existing.relations, incoming.relations),
    time: mergeTimeRefs(existing.time, incoming.time),
    provenance: mergeProvenance(existing.provenance, incoming.provenance),
    children: mergeTopicsList(existing.children, incoming.children),
  };
}

function mergeTopicsList(existing: SummaryTopic[], incoming: SummaryTopic[]): SummaryTopic[] {
  const result = existing.map((topic) => ({ ...topic, children: [...topic.children] }));
  const byKey = new Map(result.map((topic) => [normalizeKey(topic.title), topic]));
  for (const topic of incoming) {
    const key = normalizeKey(topic.title);
    if (!key) {
      result.push(topic);
      continue;
    }
    const match = byKey.get(key);
    if (match) {
      Object.assign(match, mergeTopicValues(match, topic));
    } else {
      result.push(topic);
      byKey.set(key, topic);
    }
  }
  return result;
}

function mergeConceptsList(existing: StudyConcept[], incoming: StudyConcept[]): StudyConcept[] {
  const result = [...existing];
  const byKey = new Map(result.map((concept) => [normalizeKey(concept.term), concept]));
  for (const concept of incoming) {
    const key = normalizeKey(concept.term);
    const match = key ? byKey.get(key) : undefined;
    if (!match) {
      result.push(concept);
      if (key) byKey.set(key, concept);
      continue;
    }
    match.definition = match.definition || concept.definition;
    match.explanation = mergeTextValue(match.explanation, concept.explanation);
    match.characteristics = mergeStringList(match.characteristics, concept.characteristics);
    match.classifications = mergeStringList(match.classifications, concept.classifications);
    match.examples = mergeExamples(match.examples, concept.examples);
    match.relations = mergeRelations(match.relations, concept.relations);
    match.complement = mergeTextValue(match.complement, concept.complement);
    match.examComplement = mergeTextValue(match.examComplement, concept.examComplement);
    match.time = mergeTimeRefs(match.time, concept.time);
    match.provenance = mergeProvenance(match.provenance, concept.provenance);
  }
  return result;
}

function mergeVariables(
  current: StudyFormula["variables"],
  incoming: StudyFormula["variables"],
): StudyFormula["variables"] {
  const seen = new Set(current.map((variable) => variable.symbol));
  const result = [...current];
  for (const variable of incoming) {
    if (seen.has(variable.symbol)) continue;
    seen.add(variable.symbol);
    result.push(variable);
  }
  return result;
}

function mergeFormulasList(existing: StudyFormula[], incoming: StudyFormula[]): StudyFormula[] {
  const result = [...existing];
  const byKey = new Map(result.map((formula) => [formulaKey(formula.expression, formula.name), formula]));
  for (const formula of incoming) {
    const key = formulaKey(formula.expression, formula.name);
    const match = key ? byKey.get(key) : undefined;
    if (!match) {
      result.push(formula);
      if (key) byKey.set(key, formula);
      continue;
    }
    match.name = match.name || formula.name;
    match.variables = mergeVariables(match.variables, formula.variables);
    match.whenToUse = match.whenToUse || formula.whenToUse;
    match.unitNotes = match.unitNotes || formula.unitNotes;
    match.lessonExample = match.lessonExample || formula.lessonExample;
    match.interpretation = match.interpretation || formula.interpretation;
    match.derivation = mergeStringList(match.derivation, formula.derivation);
    match.complement = mergeTextValue(match.complement, formula.complement);
    match.examComplement = mergeTextValue(match.examComplement, formula.examComplement);
    match.time = mergeTimeRefs(match.time, formula.time);
    match.provenance = mergeProvenance(match.provenance, formula.provenance);
  }
  return result;
}

function mergeExamPointsList(existing: StudyExamPoint[], incoming: StudyExamPoint[]): StudyExamPoint[] {
  const result = [...existing];
  const byKey = new Map(result.map((point) => [normalizeKey(point.text), point]));
  for (const point of incoming) {
    const key = normalizeKey(point.text);
    const match = key ? byKey.get(key) : undefined;
    if (!match) {
      result.push(point);
      if (key) byKey.set(key, point);
      continue;
    }
    match.time = mergeTimeRefs(match.time, point.time);
    match.provenance = mergeProvenance(match.provenance, point.provenance);
  }
  return result;
}

function mergeFlashcardsList(existing: StudyFlashcard[], incoming: StudyFlashcard[]): StudyFlashcard[] {
  const result = [...existing];
  const byKey = new Map(result.map((card) => [normalizeKey(card.front), card]));
  for (const card of incoming) {
    const key = normalizeKey(card.front);
    const match = key ? byKey.get(key) : undefined;
    if (!match) {
      result.push(card);
      if (key) byKey.set(key, card);
      continue;
    }
    match.back = match.back || card.back;
    match.hint = match.hint || card.hint;
    match.tags = mergeStringList(match.tags, card.tags);
    match.time = mergeTimeRefs(match.time, card.time);
    match.provenance = mergeProvenance(match.provenance, card.provenance);
  }
  return result;
}

function mergeReviewItems(current: ReviewItem[], incoming: ReviewItem[]): ReviewItem[] {
  const result = [...current];
  const byKey = new Map(result.map((item) => [normalizeKey(item.text), item]));
  for (const item of incoming) {
    const key = normalizeKey(item.text);
    const match = key ? byKey.get(key) : undefined;
    if (!match) {
      result.push(item);
      if (key) byKey.set(key, item);
      continue;
    }
    match.time = mergeTimeRefs(match.time, item.time);
  }
  return result;
}

export type MergeMaterialInput = {
  lessonTitle?: string;
  transcriptHash: string;
  transcriptChars: number;
  segmentCount: number;
  analyzedChunks: number;
  lessonDurationSec?: number | null;
};

/**
 * Funde o material novo (delta) ao material já existente. Determinístico:
 * itens antigos nunca são removidos ou sobrescritos, apenas complementados.
 */
export function mergeStudyMaterials(
  existing: StoredMaterial,
  delta: StoredMaterial,
  input: MergeMaterialInput,
): StoredMaterial {
  const overview = mergeTextValue(existing.summary.overview, delta.summary.overview).slice(0, 6000);
  const topics = mergeTopicsList(existing.summary.topics, delta.summary.topics);
  const concepts = mergeConceptsList(existing.concepts, delta.concepts);
  const formulas = mergeFormulasList(existing.formulas, delta.formulas);
  const examPoints = mergeExamPointsList(existing.examPoints, delta.examPoints);
  const flashcards = mergeFlashcardsList(existing.flashcards, delta.flashcards);
  const review: StudyReview = {
    keyPoints: mergeReviewItems(existing.review.keyPoints, delta.review.keyPoints),
    mustKnowConcepts: mergeReviewItems(existing.review.mustKnowConcepts, delta.review.mustKnowConcepts),
    essentialFormulas: mergeReviewItems(existing.review.essentialFormulas, delta.review.essentialFormulas),
    relations: mergeReviewItems(existing.review.relations, delta.review.relations),
    finalSynthesis: mergeTextValue(existing.review.finalSynthesis, delta.review.finalSynthesis).slice(0, 2400),
  };

  const coverage = mergeRanges([...existing.meta.coverage, ...delta.meta.coverage]);
  const warnings = new Set<string>();
  for (const warning of [...existing.meta.warnings, ...delta.meta.warnings]) {
    // A porcentagem é recalculada com a cobertura total, não com o delta.
    if (warning.startsWith("A transcrição cobre aproximadamente")) continue;
    warnings.add(warning);
  }
  const duration = input.lessonDurationSec ?? 0;
  if (duration > 0) {
    const covered = coverageTotal(coverage);
    if (covered < duration * 0.6) {
      warnings.add(`A transcrição cobre aproximadamente ${Math.round((covered / duration) * 100)}% da duração da videoaula.`);
    }
  }

  const mindMap = buildMindMap({
    lessonTitle: input.lessonTitle ?? existing.mindMap.root.label,
    overview,
    topics,
    concepts,
    formulas,
  });

  return {
    summary: { overview, topics },
    concepts,
    formulas,
    examPoints,
    mindMap,
    review,
    flashcards,
    meta: {
      pipelineVersion: MATERIAL_PIPELINE_VERSION,
      transcriptHash: input.transcriptHash,
      transcriptChars: input.transcriptChars,
      segmentCount: input.segmentCount,
      analyzedChunks: input.analyzedChunks,
      coverage,
      warnings: Array.from(warnings).slice(0, 20),
      generatedAt: new Date().toISOString(),
    },
  };
}

/** Resumo compacto do que já existe, para a IA não repetir o conteúdo antigo. */
function buildExistingDigest(existing: StoredMaterial): string {
  const lines: string[] = [];
  const overview = existing.summary.overview.trim();
  if (overview) lines.push(`VISÃO GERAL JÁ ESCRITA: ${overview.slice(0, 1400)}`);

  const topicTitles: string[] = [];
  const collectTopics = (topics: SummaryTopic[]) => {
    for (const topic of topics) {
      if (topic.title) topicTitles.push(topic.title);
      collectTopics(topic.children);
    }
  };
  collectTopics(existing.summary.topics);
  if (topicTitles.length) lines.push(`TÓPICOS JÁ COBERTOS: ${topicTitles.slice(0, 50).join("; ")}`);

  const concepts = existing.concepts.map((concept) => concept.term).filter(Boolean);
  if (concepts.length) lines.push(`CONCEITOS JÁ COBERTOS: ${concepts.slice(0, 60).join("; ")}`);

  const formulas = existing.formulas
    .map((formula) => (formula.name ? `${formula.name} (${formula.expression})` : formula.expression))
    .filter(Boolean);
  if (formulas.length) lines.push(`FÓRMULAS JÁ COBERTAS: ${formulas.slice(0, 40).join("; ")}`);

  const points = existing.examPoints.map((point) => point.text).filter(Boolean);
  if (points.length) lines.push(`PONTOS DE REVISÃO JÁ COBERTOS: ${points.slice(0, 40).join("; ")}`);

  const cards = existing.flashcards.map((card) => card.front).filter(Boolean);
  if (cards.length) lines.push(`FLASHCARDS JÁ EXISTENTES: ${cards.slice(0, 40).join("; ")}`);

  return lines.join("\n");
}

async function generateAiMaterial(
  prompt: string,
  options: PipelineOptions,
  label: string,
): Promise<AiMaterial> {
  const buildRequest = (extra: string) => ({
    prompt: extra ? `${prompt}\n\n${extra}` : prompt,
    schema: aiMaterialSchema,
    apiKey: options.apiKey,
    model: options.model,
    timeoutMs: options.timeoutMs,
    maxOutputTokens: options.maxOutputTokens,
    temperature: 0.15,
    fetchImpl: options.fetchImpl,
    label,
  });

  try {
    return await generateGeminiJson(buildRequest(""));
  } catch (error) {
    const retryable = error instanceof GeminiError && error.kind === "invalid";
    if (!retryable) throw error;
    // Uma única segunda tentativa, pedindo explicitamente uma resposta mais
    // compacta, para contornar JSON truncado ou fora do formato.
    return generateGeminiJson(
      buildRequest(
        "A resposta anterior não seguiu o formato exigido. Responda novamente com JSON válido, completo e mais conciso, sem markdown e sem texto fora do JSON.",
      ),
    );
  }
}

export async function generateStudyMaterial(
  context: MaterialContext,
  options: PipelineOptions = {},
): Promise<PipelineResult> {
  if (!context.transcriptText.trim()) {
    throw new GeminiError("Transcrição vazia; nada para analisar.", "invalid", 422);
  }

  const { analysis, analyzedChunks } = await analyzeLesson(context, options);

  const fullTimed = context.segments.length
    ? buildTimedTranscript(context.segments as TimestampSegment[])
    : context.transcriptText;
  const capped = capTranscript(fullTimed, MAX_MATERIAL_TRANSCRIPT_CHARS);
  const transcriptHash = computeTranscriptHash(context.transcriptText, context.segments as TimestampSegment[]);

  const prompt = buildMaterialPrompt({
    lessonTitle: context.lessonTitle,
    analysis,
    timedTranscript: capped.text,
    transcriptTruncated: capped.truncated,
    warnings: analysis.warnings,
  });

  const ai = await generateAiMaterial(prompt, options, "material");

  const material = normalizeMaterial(ai, {
    context,
    analysis,
    transcriptTruncated: capped.truncated,
    analyzedChunks,
    transcriptHash,
  });

  return { material, analysis, analyzedChunks };
}

/**
 * Gera apenas o material do trecho novo, usando o material existente como
 * contexto para não repetir assuntos. O resultado é um delta: a fusão com o
 * material antigo é feita por `mergeStudyMaterials`.
 */
export async function generateMaterialDelta(
  context: MaterialContext,
  existing: StoredMaterial,
  options: PipelineOptions = {},
): Promise<PipelineResult> {
  if (!context.transcriptText.trim()) {
    throw new GeminiError("Nenhum trecho novo para analisar.", "invalid", 422);
  }

  const { analysis, analyzedChunks } = await analyzeLesson(context, options);

  const fullTimed = context.segments.length
    ? buildTimedTranscript(context.segments as TimestampSegment[])
    : context.transcriptText;
  const capped = capTranscript(fullTimed, MAX_MATERIAL_TRANSCRIPT_CHARS);
  const transcriptHash = computeTranscriptHash(context.transcriptText, context.segments as TimestampSegment[]);

  const prompt = buildContinueMaterialPrompt({
    lessonTitle: context.lessonTitle,
    analysis,
    timedTranscript: capped.text,
    transcriptTruncated: capped.truncated,
    warnings: analysis.warnings,
    existingDigest: buildExistingDigest(existing),
    analyzedUntilSec: existing.meta.coverage.length
      ? Math.max(...existing.meta.coverage.map((range) => range.end))
      : 0,
  });

  const ai = await generateAiMaterial(prompt, options, "material-complemento");

  const material = normalizeMaterial(ai, {
    context,
    analysis,
    transcriptTruncated: capped.truncated,
    analyzedChunks,
    transcriptHash,
  });

  return { material, analysis, analyzedChunks };
}
