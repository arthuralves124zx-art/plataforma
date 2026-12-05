import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ApiError, handleApiError, json } from "@/lib/http";
import { serializeActivityDetail } from "@/lib/questions/activities/serialize";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const detailInclude = {
  subject: { select: { id: true, name: true, accent: true } },
  topic: { select: { id: true, name: true } },
  items: { orderBy: { position: "asc" } },
} as const;

/** Finaliza a atividade e só então devolve gabarito e explicações. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const { id } = await params;

    const activity = await prisma.questionActivity.findUnique({
      where: { id },
      include: detailInclude,
    });
    if (!activity || activity.userId !== user.id) throw new ApiError(404, "Atividade não encontrada.");

    if (activity.status === "completed") {
      return json({ activity: serializeActivityDetail(activity, true) });
    }

    const answeredCount = activity.items.filter((item) => item.selectedOption).length;
    const correctCount = activity.items.filter((item) => item.correct === true).length;
    const scorePercent = activity.items.length
      ? Math.round((correctCount / activity.items.length) * 100)
      : 0;

    // Fechamentos de módulo vêm do banco central: registra tentativa e
    // desempenho por questão, separados do banco compartilhado.
    const answeredQuestions = activity.items.filter(
      (item): item is typeof item & { questionId: string; selectedOption: string } =>
        Boolean(item.questionId && item.selectedOption),
    );

    const updated = await prisma.$transaction(async (tx) => {
      for (const item of answeredQuestions) {
        const correct = item.correct === true;
        await tx.questionAttempt.create({
          data: {
            userId: user.id,
            questionId: item.questionId,
            selectedOption: item.selectedOption,
            correct,
          },
        });
        const existingProgress = await tx.questionProgress.findUnique({
          where: { userId_questionId: { userId: user.id, questionId: item.questionId } },
          select: { attemptCount: true },
        });
        await tx.questionProgress.upsert({
          where: { userId_questionId: { userId: user.id, questionId: item.questionId } },
          create: {
            userId: user.id,
            questionId: item.questionId,
            attemptCount: 1,
            correct,
            lastSelected: item.selectedOption,
            lastAt: new Date(),
          },
          update: {
            attemptCount: (existingProgress?.attemptCount ?? 0) + 1,
            correct,
            lastSelected: item.selectedOption,
            lastAt: new Date(),
          },
        });
      }

      return tx.questionActivity.update({
        where: { id },
        data: {
          status: "completed",
          completedAt: new Date(),
          answeredCount,
          correctCount,
          scorePercent,
        },
        include: detailInclude,
      });
    });

    return json({ activity: serializeActivityDetail(updated, true) });
  } catch (error) {
    return handleApiError(error);
  }
}
