import { isFullyCompleted } from "@/lib/ai/store";
import { prisma } from "@/lib/db";
import { aiAssistantEnabled, env } from "@/lib/env";
import { ApiError } from "@/lib/http";
import { logger } from "@/lib/logger";
import { generateLessonQuestions } from "./lesson-service";

/**
 * Fila leve, em processo, para gerar questões quando a aula é concluída.
 * A conclusão da aula nunca espera a IA: o endpoint apenas enfileira e dispara
 * este worker. A idempotência fica na unique de `LessonQuestionGeneration.lessonId`.
 */

const globalForLessonQuestions = globalThis as unknown as {
  lessonQuestionBusy?: boolean;
  lessonQuestionTimer?: NodeJS.Timeout;
};

export type EnqueueResult = "queued" | "skipped" | "already";

/**
 * Verifica as condições e enfileira a geração de questões de uma aula.
 * Só gera quando a aula tem progresso concluído e transcrição/material completos.
 */
export async function maybeEnqueueLessonQuestions(lessonId: string): Promise<EnqueueResult> {
  if (!aiAssistantEnabled()) return "skipped";

  const [existing, material] = await Promise.all([
    prisma.lessonQuestionGeneration.findUnique({
      where: { lessonId },
      select: { status: true, sourceHash: true },
    }),
    prisma.lessonStudyMaterial.findUnique({
      where: { lessonId },
      select: { transcriptHash: true },
    }),
  ]);

  if (existing) {
    if (existing.status !== "failed") return "already";
    // Não repete a geração de uma aula que já falhou com a mesma fonte.
    if (!material?.transcriptHash || material.transcriptHash === existing.sourceHash) {
      return "already";
    }
  }

  const [lesson, fullyCompleted, completedProgress] = await Promise.all([
    prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { moduleId: true, module: { select: { subjectId: true } } },
    }),
    isFullyCompleted(lessonId),
    prisma.lessonProgress.findFirst({
      where: { lessonId, completed: true },
      select: { id: true },
    }),
  ]);
  if (!lesson || !fullyCompleted || !completedProgress) return "skipped";

  await prisma.lessonQuestionGeneration.upsert({
    where: { lessonId },
    create: {
      lessonId,
      moduleId: lesson.moduleId,
      subjectId: lesson.module.subjectId,
      status: "pending",
      sourceHash: material?.transcriptHash ?? null,
    },
    update: {
      moduleId: lesson.moduleId,
      subjectId: lesson.module.subjectId,
      status: "pending",
      sourceHash: material?.transcriptHash ?? null,
      lastError: null,
    },
  });

  kickLessonQuestionWorker();
  return "queued";
}

/**
 * Reenfileira manualmente uma geração que falhou (ex.: provedor indisponível
 * naquele instante). Diferente do enfileiramento automático, não bloqueia a
 * repetição pela mesma fonte — mas continua exigindo aula, transcrição e
 * material completos.
 */
export async function requeueLessonQuestions(lessonId: string): Promise<EnqueueResult> {
  if (!aiAssistantEnabled()) return "skipped";

  const [existing, material, lesson, fullyCompleted, completedProgress] = await Promise.all([
    prisma.lessonQuestionGeneration.findUnique({
      where: { lessonId },
      select: { status: true },
    }),
    prisma.lessonStudyMaterial.findUnique({
      where: { lessonId },
      select: { transcriptHash: true },
    }),
    prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { moduleId: true, module: { select: { subjectId: true } } },
    }),
    isFullyCompleted(lessonId),
    prisma.lessonProgress.findFirst({
      where: { lessonId, completed: true },
      select: { id: true },
    }),
  ]);

  if (!lesson || !fullyCompleted || !completedProgress) return "skipped";
  if (existing?.status === "pending" || existing?.status === "generating") return "already";

  await prisma.lessonQuestionGeneration.upsert({
    where: { lessonId },
    create: {
      lessonId,
      moduleId: lesson.moduleId,
      subjectId: lesson.module.subjectId,
      status: "pending",
      sourceHash: material?.transcriptHash ?? null,
    },
    update: {
      moduleId: lesson.moduleId,
      subjectId: lesson.module.subjectId,
      status: "pending",
      sourceHash: material?.transcriptHash ?? null,
      lastError: null,
      startedAt: null,
      completedAt: null,
    },
  });

  kickLessonQuestionWorker();
  return "queued";
}

async function processOne(id: string): Promise<void> {
  const claimed = await prisma.lessonQuestionGeneration.updateMany({
    where: { id, status: "pending" },
    data: { status: "generating", startedAt: new Date(), lastError: null },
  });
  if (claimed.count === 0) return;

  const row = await prisma.lessonQuestionGeneration.findUnique({ where: { id } });
  if (!row) return;

  try {
    const result = await generateWithProviderRetry(row.lessonId);
    const status = result.created > 0 ? "completed" : "partial";
    await prisma.lessonQuestionGeneration.update({
      where: { id },
      data: {
        status,
        questionCount: result.created,
        provider: result.provider,
        model: result.model,
        sourceHash: result.sourceHash,
        completedAt: new Date(),
        lastError: null,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 800) : String(error).slice(0, 800);
    logger.warn("Falha ao gerar questões da aula", { lessonId: row.lessonId, error: message });
    await prisma.lessonQuestionGeneration.update({
      where: { id },
      data: { status: "failed", lastError: message, completedAt: new Date() },
    });
  }
}

/** Espera antes de repetir uma falha temporária (429, 503 ou 504). */
export function lessonWorkerRetryDelay(error: unknown, attempt: number): number | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 429) {
    const details = error.details as { retryAfterMs?: unknown } | undefined;
    const ms = Number(details?.retryAfterMs);
    return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 60_000) : 12_000;
  }
  if (error.status === 503 || error.status === 504) {
    // Uma nova tentativa resolve indisponibilidade momentânea do provedor.
    return attempt === 0 ? 15_000 : null;
  }
  return null;
}

/**
 * O worker roda em segundo plano, então pode esperar a janela de rate limit
 * (ou uma falha temporária do provedor) e tentar de novo em vez de marcar a
 * aula como falha definitiva.
 */
async function generateWithProviderRetry(
  lessonId: string,
): Promise<Awaited<ReturnType<typeof generateLessonQuestions>>> {
  const maxRetries = 2;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await generateLessonQuestions(lessonId);
    } catch (error) {
      const delay = lessonWorkerRetryDelay(error, attempt);
      if (delay === null || attempt >= maxRetries) throw error;
      logger.warn("Geração de questões falhou temporariamente; tentando novamente após espera", {
        lessonId,
        attempt: attempt + 1,
        delayMs: delay,
      });
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

export function kickLessonQuestionWorker(): void {
  if (process.env.LUMINA_DISABLE_LESSON_QUESTION_WORKER === "1") return;
  if (globalForLessonQuestions.lessonQuestionBusy) return;
  globalForLessonQuestions.lessonQuestionBusy = true;

  void (async () => {
    try {
      while (true) {
        const job = await prisma.lessonQuestionGeneration.findFirst({
          where: { status: "pending" },
          orderBy: { createdAt: "asc" },
          select: { id: true },
        });
        if (!job) break;
        await processOne(job.id);
      }
    } finally {
      globalForLessonQuestions.lessonQuestionBusy = false;
    }
  })().catch((error) => logger.error("Worker de questões por aula interrompido", error));
}

/** Chamado uma vez por processo em `instrumentation.ts`. */
export async function startLessonQuestionWorker(): Promise<void> {
  if (process.env.LUMINA_DISABLE_LESSON_QUESTION_WORKER === "1") return;

  // Requisições interrompidas no meio deixam o registro travado em "generating".
  await prisma.lessonQuestionGeneration.updateMany({
    where: { status: "generating", startedAt: { lt: new Date(Date.now() - 15 * 60_000) } },
    data: { status: "pending", lastError: null },
  });

  if (globalForLessonQuestions.lessonQuestionTimer) return;
  globalForLessonQuestions.lessonQuestionTimer = setInterval(() => kickLessonQuestionWorker(), 5_000);
  globalForLessonQuestions.lessonQuestionTimer.unref?.();
  kickLessonQuestionWorker();
}

/** Quantas questões por aula o worker tenta gerar (exposto para testes). */
export const lessonQuestionTarget = env.LESSON_QUESTION_COUNT;
