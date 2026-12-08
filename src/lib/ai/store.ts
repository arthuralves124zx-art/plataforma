import { prisma } from "@/lib/db";
import { toLatex } from "@/lib/math/latex";
import { buildMindMap } from "./mind-map";
import { coversDuration, mergeRanges } from "./timestamps";
import {
  MATERIAL_PIPELINE_VERSION,
  normalizeKey,
  slugId,
  type LessonAnalysis,
  type MaterialMeta,
  type StoredMaterial,
  type StudyConcept,
  type StudyExamPoint,
  type StudyFlashcard,
  type StudyFormula,
  type StudyMaterial,
  type StudyReview,
  type StudySummary,
  type SummaryTopic,
} from "./material-schema";

/**
 * Acesso a dados do piloto IA. Todos os modelos são novos e isolados;
 * este arquivo é a única camada que fala com o Prisma para essas tabelas.
 */

export const LOCK_TTL_MS = 10 * 60_000;

export type CoverageRange = { start: number; end: number };

/** Une intervalos de segundos, juntando trechos sobrepostos ou quase colados. */
export function mergeCoverage(ranges: CoverageRange[]): CoverageRange[] {
  return mergeRanges(ranges);
}

export async function lessonExists(lessonId: string): Promise<boolean> {
  const lesson = await prisma.lesson.findUnique({ where: { id: lessonId }, select: { id: true } });
  return Boolean(lesson);
}

export async function getTranscript(lessonId: string) {
  return prisma.lessonTranscript.findUnique({ where: { lessonId } });
}

/**
 * Próximo `seq` livre de uma transcrição: `max(seq) + 1` (0 quando não há
 * segmentos). Usado pelo `start` para retomar uma transcrição `partial` sem
 * sobrescrever os trechos já gravados.
 */
export async function nextSeqFor(transcriptId: string): Promise<number> {
  const last = await prisma.lessonTranscriptSegment.findFirst({
    where: { transcriptId },
    orderBy: { seq: "desc" },
    select: { seq: true },
  });
  return (last?.seq ?? -1) + 1;
}

export async function getMaterial(lessonId: string) {
  return prisma.lessonStudyMaterial.findUnique({ where: { lessonId } });
}

export async function getLock(lessonId: string) {
  return prisma.aiProcessingLock.findUnique({ where: { lessonId } });
}

export async function getTranscriptBundle(lessonId: string) {
  const [transcript, material] = await Promise.all([getTranscript(lessonId), getMaterial(lessonId)]);
  const segments = transcript
    ? await prisma.lessonTranscriptSegment.findMany({
        where: { transcriptId: transcript.id },
        orderBy: { seq: "asc" },
      })
    : [];
  return { transcript, segments, material };
}

/**
 * true apenas quando transcrição e material estão completos E a cobertura do
 * material cobre praticamente toda a aula. O status sozinho não basta: uma
 * análise interrompida no meio também pode ter sido marcada como concluída no
 * passado, e o aluno precisa poder continuar de onde parou.
 */
/**
 * Apaga transcrição, segmentos e material de uma aula para permitir uma nova
 * captura do zero ("Regerar análise"). Não toca em progresso, anotações nem
 * questões já geradas.
 */
export async function resetTranscriptArtifacts(lessonId: string) {
  await prisma.$transaction([
    prisma.lessonTranscriptSegment.deleteMany({ where: { lessonId } }),
    prisma.lessonStudyMaterial.deleteMany({ where: { lessonId } }),
    prisma.lessonTranscript.deleteMany({ where: { lessonId } }),
  ]);
}

export async function isFullyCompleted(lessonId: string): Promise<boolean> {
  const [transcript, material, lesson] = await Promise.all([
    getTranscript(lessonId),
    getMaterial(lessonId),
    prisma.lesson.findUnique({ where: { id: lessonId }, select: { durationSec: true } }),
  ]);
  if (transcript?.status !== "completed" || material?.status !== "completed") return false;

  const meta = parseJson<MaterialMeta>(material.metaJson);
  return coversDuration(meta?.coverage ?? [], lesson?.durationSec);
}

/**
 * Tenta reservar o lock da aula. Atômico o bastante para uma instância:
 * um updateMany condicional + create com unique(lessonId) em caso de corrida.
 */
export async function acquireLock(input: {
  lessonId: string;
  kind: string;
  lockedBy: string;
  ttlMs?: number;
}): Promise<boolean> {
  const now = new Date();
  const lockExpiresAt = new Date(now.getTime() + (input.ttlMs ?? LOCK_TTL_MS));

  const updated = await prisma.aiProcessingLock.updateMany({
    where: {
      lessonId: input.lessonId,
      OR: [{ status: { not: "locked" } }, { lockExpiresAt: null }, { lockExpiresAt: { lt: now } }],
    },
    data: {
      kind: input.kind,
      lockedBy: input.lockedBy,
      lockExpiresAt,
      status: "locked",
      lastError: null,
      attempts: { increment: 1 },
    },
  });
  if (updated.count > 0) return true;

  try {
    await prisma.aiProcessingLock.create({
      data: {
        lessonId: input.lessonId,
        kind: input.kind,
        lockedBy: input.lockedBy,
        lockExpiresAt,
        status: "locked",
        attempts: 1,
      },
    });
    return true;
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return false;
    throw error;
  }
}

/** Renova a expiração do lock (chamado a cada chunk). */
export async function touchLock(lessonId: string, lockedBy: string, ttlMs = LOCK_TTL_MS): Promise<boolean> {
  const now = new Date();
  const updated = await prisma.aiProcessingLock.updateMany({
    where: { lessonId, lockedBy, status: "locked" },
    data: { lockExpiresAt: new Date(now.getTime() + ttlMs) },
  });
  return updated.count > 0;
}

/** Libera o lock (idle para sucesso, failed para erro definitivo). */
export async function releaseLock(input: {
  lessonId: string;
  lockedBy: string;
  status?: "idle" | "failed";
  lastError?: string | null;
}): Promise<void> {
  await prisma.aiProcessingLock.updateMany({
    where: { lessonId: input.lessonId, lockedBy: input.lockedBy },
    data: {
      lockExpiresAt: null,
      lockedBy: null,
      status: input.status ?? "idle",
      lastError: input.lastError ?? null,
    },
  });
}

/** Mantém um lock válido cujo dono seja o usuário e ainda não expirou. */
export async function isLockHeldBy(lessonId: string, lockedBy: string): Promise<boolean> {
  const lock = await getLock(lessonId);
  if (!lock) return false;
  if (lock.status !== "locked" || lock.lockedBy !== lockedBy) return false;
  return Boolean(lock.lockExpiresAt && lock.lockExpiresAt.getTime() > Date.now());
}

export async function startTranscriptRecord(input: {
  lessonId: string;
  language: string;
  model: string;
  provider?: string;
  sourceVersion?: string | null;
}) {
  return prisma.lessonTranscript.upsert({
    where: { lessonId: input.lessonId },
    create: {
      lessonId: input.lessonId,
      status: "starting",
      language: input.language,
      provider: input.provider ?? "groq",
      model: input.model,
      sourceVersion: input.sourceVersion ?? null,
    },
    update: {
      status: "starting",
      language: input.language,
      provider: input.provider ?? "groq",
      model: input.model,
      sourceVersion: input.sourceVersion ?? null,
      lastError: null,
      completedAt: null,
    },
  });
}

export async function updateTranscript(
  lessonId: string,
  data: {
    status?: string;
    model?: string | null;
    language?: string;
    sourceVersion?: string | null;
    textFull?: string | null;
    coverageJson?: string | null;
    lastError?: string | null;
    completedAt?: Date | null;
  },
) {
  return prisma.lessonTranscript.update({ where: { lessonId }, data });
}

/**
 * Grava/atualiza um segmento e recalcula texto integral + cobertura.
 * Idempotente por (transcriptId, seq) para permitir retry do mesmo chunk.
 */
export async function appendTranscriptSegment(input: {
  transcriptId: string;
  lessonId: string;
  seq: number;
  startSec: number;
  endSec: number;
  text: string;
}): Promise<{ segmentId: string; status: string; textFull: string; coverage: CoverageRange[] }> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.lessonTranscriptSegment.findFirst({
      where: { transcriptId: input.transcriptId, seq: input.seq },
    });

    const segment = existing
      ? await tx.lessonTranscriptSegment.update({
          where: { id: existing.id },
          data: {
            startSec: input.startSec,
            endSec: input.endSec,
            text: input.text,
            isFinal: true,
          },
        })
      : await tx.lessonTranscriptSegment.create({
          data: {
            transcriptId: input.transcriptId,
            lessonId: input.lessonId,
            seq: input.seq,
            startSec: input.startSec,
            endSec: input.endSec,
            text: input.text,
            isFinal: true,
          },
        });

    const segments = await tx.lessonTranscriptSegment.findMany({
      where: { transcriptId: input.transcriptId },
      orderBy: { seq: "asc" },
      select: { startSec: true, endSec: true, text: true },
    });

    const textFull = segments
      .map((item) => item.text.trim())
      .filter(Boolean)
      .join(" ")
      .trim();
    const coverage = mergeCoverage(segments.map((item) => ({ start: item.startSec, end: item.endSec })));

    const transcript = await tx.lessonTranscript.update({
      where: { id: input.transcriptId },
      data: {
        status: "transcribing",
        textFull,
        coverageJson: JSON.stringify(coverage),
        lastError: null,
      },
    });

    return { segmentId: segment.id, status: transcript.status, textFull, coverage };
  });
}

export type MaterialState = {
  lessonId: string;
  transcriptId?: string | null;
  model: string;
  status: "pending" | "generating" | "completed" | "failed";
  material?: StoredMaterial | null;
  analysis?: LessonAnalysis | null;
  transcriptHash?: string | null;
  pipelineVersion?: string;
  generatedById?: string | null;
  lastError?: string | null;
};

/** Cria/atualiza o registro de material. Em sucesso grava cada seção em JSON. */
export async function saveMaterial(state: MaterialState) {
  const material = state.material ?? null;
  const data = {
    transcriptId: state.transcriptId ?? null,
    model: state.model,
    status: state.status,
    pipelineVersion: state.pipelineVersion ?? MATERIAL_PIPELINE_VERSION,
    transcriptHash: state.transcriptHash ?? null,
    generatedById: state.generatedById ?? null,
    // `undefined` mantém a análise já salva. Só apagamos quando o chamador
    // explicitamente passa `null` (ex.: regeneração sem análise).
    analysisJson:
      state.analysis === undefined ? undefined : state.analysis ? JSON.stringify(state.analysis) : null,
    summaryJson: material ? JSON.stringify(material.summary) : null,
    conceptsJson: material ? JSON.stringify(material.concepts) : null,
    formulasJson: material ? JSON.stringify(material.formulas) : null,
    examPointsJson: material ? JSON.stringify(material.examPoints) : null,
    mindMapJson: material ? JSON.stringify(material.mindMap) : null,
    reviewJson: material ? JSON.stringify(material.review) : null,
    flashcardsJson: material ? JSON.stringify(material.flashcards) : null,
    metaJson: material ? JSON.stringify(material.meta) : null,
    lastError: state.lastError ?? null,
  };

  return prisma.lessonStudyMaterial.upsert({
    where: { lessonId: state.lessonId },
    create: { lessonId: state.lessonId, ...data },
    update: data,
  });
}

/**
 * Marca o material como em geração sem apagar o conteúdo anterior. Assim, se
 * a atualização falhar, o aluno continua com a versão válida que já existia.
 */
export async function markMaterialGenerating(input: {
  lessonId: string;
  transcriptId: string;
  model: string;
  generatedById: string;
}) {
  return prisma.lessonStudyMaterial.upsert({
    where: { lessonId: input.lessonId },
    create: {
      lessonId: input.lessonId,
      transcriptId: input.transcriptId,
      model: input.model,
      status: "generating",
      pipelineVersion: MATERIAL_PIPELINE_VERSION,
      generatedById: input.generatedById,
    },
    update: {
      transcriptId: input.transcriptId,
      model: input.model,
      status: "generating",
      generatedById: input.generatedById,
      lastError: null,
    },
  });
}

export async function markMaterialFailed(lessonId: string, message: string, model: string) {
  return prisma.lessonStudyMaterial.updateMany({
    where: { lessonId },
    data: {
      status: "failed",
      lastError: message.slice(0, 500),
      model,
    },
  });
}

function parseJson<T>(value: string | null): T | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

export function parseCoverageJson(value: string | null): CoverageRange[] | null {
  return parseJson<CoverageRange[]>(value);
}

function legacyString(value: string | null): string {
  const parsed = parseJson<unknown>(value);
  return typeof parsed === "string" ? parsed : "";
}

function legacyList<T>(value: string | null): T[] {
  const parsed = parseJson<unknown>(value);
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

function legacyTime() {
  return null;
}

/**
 * Converte materiais do piloto v1 (resumo raso) para o contrato v2, mantendo o
 * conteúdo acessível até que o aluno peça a atualização. Nada é inventado: os
 * campos simplesmente recebem o que já existia, sem timestamps.
 */
function upgradeLegacyMaterial(row: {
  summaryJson: string | null;
  conceptsJson: string | null;
  formulasJson: string | null;
  examPointsJson: string | null;
  reviewJson: string | null;
  flashcardsJson: string | null;
  updatedAt?: Date;
}): StoredMaterial {
  const summaryText = legacyString(row.summaryJson);
  const oldConcepts = legacyList<{ term?: string; definition?: string }>(row.conceptsJson);
  const oldFormulas = legacyList<{ name?: string; expression?: string; when?: string }>(row.formulasJson);
  const oldExamPoints = legacyList<string | { text?: string }>(row.examPointsJson);
  const oldReview = legacyList<string | { text?: string }>(row.reviewJson);
  const oldFlashcards = legacyList<{ front?: string; back?: string }>(row.flashcardsJson);

  const concepts: StudyConcept[] = oldConcepts
    .filter((concept) => concept.term && concept.definition)
    .map((concept, index) => ({
      id: slugId("conceito", concept.term ?? "", index),
      term: concept.term ?? "",
      definition: concept.definition ?? "",
      explanation: "",
      characteristics: [],
      classifications: [],
      examples: [],
      relations: [],
      complement: "",
      examComplement: "",
      time: legacyTime(),
      provenance: "lesson",
    }));

  const formulas: StudyFormula[] = oldFormulas
    .filter((formula) => formula.name && formula.expression)
    .map((formula, index) => ({
      id: slugId("formula", formula.name ?? "", index),
      name: formula.name ?? "",
      expression: formula.expression ?? "",
      variables: [],
      whenToUse: formula.when ?? "",
      unitNotes: "",
      lessonExample: "",
      interpretation: "",
      derivation: [],
      complement: "",
      examComplement: "",
      time: legacyTime(),
      provenance: "lesson",
    }));

  const examPoints: StudyExamPoint[] = oldExamPoints
    .map((point, index) => ({
      id: `prova-legado-${index}`,
      text: typeof point === "string" ? point : point.text ?? "",
      category: "outro" as const,
      emphasis: "media" as const,
      time: legacyTime(),
      provenance: "lesson" as const,
    }))
    .filter((point) => point.text);

  const reviewItems = oldReview
    .map((item, index) => ({
      id: `revisao-legado-${index}`,
      text: typeof item === "string" ? item : item.text ?? "",
      time: legacyTime(),
    }))
    .filter((item) => item.text);

  const flashcards: StudyFlashcard[] = oldFlashcards
    .filter((card) => card.front && card.back)
    .map((card, index) => ({
      id: `cartao-legado-${index}`,
      front: card.front ?? "",
      back: card.back ?? "",
      hint: "",
      tags: [],
      time: legacyTime(),
      provenance: "lesson",
    }));

  const topics: SummaryTopic[] = summaryText
    ? [
        {
          id: "topico-legado-resumo",
          title: "Resumo da aula",
          explanation: summaryText,
          keyIdea: "",
          characteristics: [],
          classifications: [],
          rules: [],
          examples: [],
          applications: [],
          relations: [],
          time: legacyTime(),
          provenance: "lesson",
          children: [],
        },
      ]
    : [];

  const summary: StudySummary = { overview: summaryText, topics };
  const review: StudyReview = {
    keyPoints: reviewItems,
    mustKnowConcepts: [],
    essentialFormulas: [],
    relations: [],
    finalSynthesis: summaryText.slice(0, 420),
  };

  return {
    summary,
    concepts,
    formulas,
    examPoints,
    mindMap: buildMindMap({
      lessonTitle: "Aula",
      overview: summaryText,
      topics,
      concepts,
      formulas,
    }),
    review,
    flashcards,
    meta: {
      pipelineVersion: "1",
      transcriptHash: "",
      transcriptChars: 0,
      segmentCount: 0,
      analyzedChunks: 0,
      coverage: [],
      warnings: [
        "Este material foi gerado pela versão anterior do assistente (resumo superficial, sem timestamps). Atualize para obter a apostila completa.",
      ],
      generatedAt: (row.updatedAt ?? new Date()).toISOString(),
    },
  };
}

export function readStoredMaterial(row: {
  summaryJson: string | null;
  conceptsJson: string | null;
  formulasJson: string | null;
  examPointsJson: string | null;
  mindMapJson: string | null;
  reviewJson: string | null;
  flashcardsJson: string | null;
  metaJson: string | null;
  pipelineVersion: string;
  updatedAt?: Date;
}): StoredMaterial | null {
  const summary = parseJson<StudySummary>(row.summaryJson);
  const concepts = parseJson<StudyConcept[]>(row.conceptsJson);
  const formulas = parseJson<StudyFormula[]>(row.formulasJson);
  const examPoints = parseJson<StudyExamPoint[]>(row.examPointsJson);
  const mindMap = parseJson<StoredMaterial["mindMap"]>(row.mindMapJson);
  const review = parseJson<StudyReview>(row.reviewJson);
  const flashcards = parseJson<StudyFlashcard[]>(row.flashcardsJson);
  const meta = parseJson<MaterialMeta>(row.metaJson);

  const looksV2 =
    row.pipelineVersion !== "1" &&
    summary &&
    Array.isArray(summary.topics) &&
    mindMap?.root &&
    review?.keyPoints &&
    meta;

  if (looksV2 && summary && concepts && formulas && examPoints && mindMap && review && flashcards && meta) {
    return {
      summary,
      concepts,
      formulas,
      examPoints,
      mindMap,
      review,
      flashcards,
      meta,
    };
  }

  return upgradeLegacyMaterial(row);
}

export function materialHasContent(row: {
  summaryJson: string | null;
  mindMapJson: string | null;
  conceptsJson: string | null;
}): boolean {
  return Boolean(row.summaryJson || row.mindMapJson || row.conceptsJson);
}

export function parseAnalysisJson(value: string | null): LessonAnalysis | null {
  return parseJson<LessonAnalysis>(value);
}

export function serializeMaterial(row: {
  id: string;
  lessonId: string;
  transcriptId: string | null;
  model: string;
  status: string;
  pipelineVersion: string;
  transcriptHash: string | null;
  generatedById: string | null;
  analysisJson: string | null;
  summaryJson: string | null;
  conceptsJson: string | null;
  formulasJson: string | null;
  examPointsJson: string | null;
  mindMapJson: string | null;
  reviewJson: string | null;
  flashcardsJson: string | null;
  metaJson: string | null;
  lastError: string | null;
  updatedAt: Date;
}) {
  const hasContent = Boolean(row.summaryJson || row.mindMapJson || row.conceptsJson);
  const material = hasContent ? readStoredMaterial(row) : null;
  const formulas = material?.formulas
    ? material.formulas.map((formula) => ({
        ...formula,
        expression: toLatex(formula.expression),
        variables: formula.variables.map((variable) => ({
          ...variable,
          symbol: toLatex(variable.symbol),
          unit: variable.unit ? toLatex(variable.unit) : "",
        })),
      }))
    : null;
  return {
    id: row.id,
    lessonId: row.lessonId,
    transcriptId: row.transcriptId,
    model: row.model,
    status: row.status,
    pipelineVersion: row.pipelineVersion,
    transcriptHash: row.transcriptHash,
    generatedById: row.generatedById,
    lastError: row.lastError,
    updatedAt: row.updatedAt,
    summary: material?.summary ?? null,
    concepts: material?.concepts ?? null,
    formulas,
    examPoints: material?.examPoints ?? null,
    mindMap: material?.mindMap ?? null,
    review: material?.review ?? null,
    flashcards: material?.flashcards ?? null,
    meta: material?.meta ?? null,
  };
}

export function isMaterialStale(
  row: { pipelineVersion: string; transcriptHash: string | null } | null,
  currentHash: string,
): boolean {
  if (!row) return false;
  return row.pipelineVersion !== MATERIAL_PIPELINE_VERSION || row.transcriptHash !== currentHash;
}

export async function getLessonMeta(lessonId: string) {
  return prisma.lesson.findUnique({
    where: { id: lessonId },
    select: { id: true, title: true, durationSec: true },
  });
}

/** Materiais antigos com IDs duplicados não devem quebrar a deduplicação. */
export function uniqueMaterialKeys(material: StudyMaterial): string[] {
  return [
    ...material.concepts.map((concept) => `c:${normalizeKey(concept.term)}`),
    ...material.formulas.map((formula) => `f:${normalizeKey(formula.expression)}`),
  ];
}
