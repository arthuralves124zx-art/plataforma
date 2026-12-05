import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireUser, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { logger } from "@/lib/logger";
import { progressSchema } from "@/lib/validation";

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const input = await parseBody(request, progressSchema);
    const lesson = await prisma.lesson.findUnique({ where: { id: input.lessonId }, select: { id: true, durationSec: true } });
    if (!lesson) throw new ApiError(404, "Aula não encontrada.");

    // A duração sempre vem do banco: o cliente não pode inflar o próprio progresso.
    const duration = lesson.durationSec ?? 0;
    const computedPercent = duration > 0 ? Math.min(100, Math.round((input.positionSec / duration) * 1000) / 10) : 0;

    const existing = await prisma.lessonProgress.findUnique({
      where: { userId_lessonId: { userId: user.id, lessonId: input.lessonId } },
    });
    // Um save de posição não pode desfazer uma conclusão já persistida.
    const completed = input.completed ?? (
      Boolean(existing?.completed) || (duration > 0 && computedPercent >= 95)
    );
    const percent = Math.max(existing?.percent ?? 0, computedPercent);

    const [progress] = await prisma.$transaction([
      prisma.lessonProgress.upsert({
        where: { userId_lessonId: { userId: user.id, lessonId: input.lessonId } },
        create: {
          userId: user.id,
          lessonId: input.lessonId,
          positionSec: input.positionSec,
          percent,
          completed,
          completedAt: completed ? new Date() : null,
          lastAccessedAt: new Date(),
        },
        update: {
          positionSec: input.positionSec,
          percent,
          completed,
          completedAt: completed ? (existing?.completedAt ?? new Date()) : null,
          lastAccessedAt: new Date(),
        },
      }),
      prisma.watchActivity.create({
        data: { userId: user.id, lessonId: input.lessonId, positionSec: input.positionSec },
      }),
    ]);

    // A geração de questões é assíncrona: a conclusão da aula nunca espera a IA.
    if (progress.completed) {
      void import("@/lib/questions/generation/lesson-worker")
        .then((module) => module.maybeEnqueueLessonQuestions(input.lessonId))
        .catch((error) => logger.warn("Não foi possível enfileirar as questões da aula", {
          lessonId: input.lessonId,
          error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
        }));
    }

    return json({
      progress: {
        positionSec: progress.positionSec,
        percent: progress.percent,
        completed: progress.completed,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
