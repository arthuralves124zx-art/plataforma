import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requeueLessonQuestions } from "@/lib/questions/generation/lesson-worker";
import { ApiError, handleApiError, json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ lessonId: string }> };

/** Estado da geração automática de questões de uma aula concluída. */
export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    await requireUser(request);
    const { lessonId } = await params;

    const lesson = await prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { id: true },
    });
    if (!lesson) throw new ApiError(404, "Aula não encontrada.");

    const generation = await prisma.lessonQuestionGeneration.findUnique({
      where: { lessonId },
      select: {
        status: true,
        questionCount: true,
        provider: true,
        model: true,
        lastError: true,
        completedAt: true,
        updatedAt: true,
      },
    });

    return json({
      generation: generation
        ? {
            status: generation.status,
            questionCount: generation.questionCount,
            provider: generation.provider,
            model: generation.model,
            lastError: generation.lastError,
            completedAt: generation.completedAt?.toISOString() ?? null,
            updatedAt: generation.updatedAt.toISOString(),
          }
        : null,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Reenfileira a geração de uma aula que falhou por indisponibilidade temporária. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    await requireUser(request);
    const { lessonId } = await params;

    const lesson = await prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { id: true },
    });
    if (!lesson) throw new ApiError(404, "Aula não encontrada.");

    const result = await requeueLessonQuestions(lessonId);
    if (result === "skipped") {
      throw new ApiError(
        409,
        "Conclua a aula e gere o material de estudos antes de tentar novamente.",
      );
    }

    return json({ queued: result === "queued", status: result });
  } catch (error) {
    return handleApiError(error);
  }
}
