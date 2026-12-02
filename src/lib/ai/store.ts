import { prisma } from "@/lib/db";
import type { StudyMaterial } from "./schemas";

/**
 * Acesso a dados do piloto IA. Todos os modelos são novos e isolados;
 * este arquivo é a única camada que fala com o Prisma para essas tabelas.
 */

export const LOCK_TTL_MS = 10 * 60_000;

export type CoverageRange = { start: number; end: number };

/** Une intervalos de segundos, juntando trechos sobrepostos ou quase colados. */
export function mergeCoverage(ranges: CoverageRange[]): CoverageRange[] {
  const sorted = ranges
    .filter((range) => Number.isFinite(range.start) && Number.isFinite(range.end) && range.end >= range.start)
    .sort((a, b) => a.start - b.start);
  const merged: CoverageRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end + 0.5) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ start: range.start, end: range.end });
    }
  }
  return merged;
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

/** true apenas quando transcrição e material já estão completos. */
export async function isFullyCompleted(lessonId: string): Promise<boolean> {
  const [transcript, material] = await Promise.all([getTranscript(lessonId), getMaterial(lessonId)]);
  return transcript?.status === "completed" && material?.status === "completed";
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
  material?: StudyMaterial | null;
};

/** Cria/atualiza o registro de material. Em sucesso grava cada seção em JSON. */
export async function saveMaterial(state: MaterialState) {
  const material = state.material ?? null;
  const data = {
    transcriptId: state.transcriptId ?? null,
    model: state.model,
    status: state.status,
    summaryJson: material ? JSON.stringify(material.summary) : null,
    conceptsJson: material ? JSON.stringify(material.concepts) : null,
    formulasJson: material ? JSON.stringify(material.formulas) : null,
    examPointsJson: material ? JSON.stringify(material.examPoints) : null,
    reviewJson: material ? JSON.stringify(material.review) : null,
    flashcardsJson: material ? JSON.stringify(material.flashcards) : null,
  };

  return prisma.lessonStudyMaterial.upsert({
    where: { lessonId: state.lessonId },
    create: { lessonId: state.lessonId, ...data },
    update: data,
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

export function serializeMaterial(row: {
  id: string;
  lessonId: string;
  transcriptId: string | null;
  model: string;
  status: string;
  summaryJson: string | null;
  conceptsJson: string | null;
  formulasJson: string | null;
  examPointsJson: string | null;
  reviewJson: string | null;
  flashcardsJson: string | null;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    lessonId: row.lessonId,
    transcriptId: row.transcriptId,
    model: row.model,
    status: row.status,
    summary: parseJson<string>(row.summaryJson),
    concepts: parseJson<unknown[]>(row.conceptsJson),
    formulas: parseJson<unknown[]>(row.formulasJson),
    examPoints: parseJson<unknown[]>(row.examPointsJson),
    review: parseJson<unknown[]>(row.reviewJson),
    flashcards: parseJson<unknown[]>(row.flashcardsJson),
    updatedAt: row.updatedAt,
  };
}
