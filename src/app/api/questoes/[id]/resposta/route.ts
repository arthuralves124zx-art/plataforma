import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { answerSchema, parseAlternatives } from "@/lib/questions/schemas";

type Ctx = { params: Promise<{ id: string }> };

const DOUBLE_SUBMIT_WINDOW_MS = 2500;

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const { id } = await params;
    const input = await parseBody(request, answerSchema);

    const question = await prisma.question.findUnique({
      where: { id },
      select: { id: true, status: true, alternatives: true, correctOption: true, resolution: true, explanation: true },
    });
    if (!question || question.status !== "approved") throw new ApiError(404, "Questão não encontrada.");
    if (!question.correctOption) throw new ApiError(409, "Esta questão ainda não possui gabarito revisado.");
    if (!parseAlternatives(question.alternatives).some((alternative) => alternative.key === input.selectedOption)) {
      throw new ApiError(400, "Alternativa inválida para esta questão.");
    }

    const correct = input.selectedOption === question.correctOption;
    const now = new Date();
    const recent = await prisma.questionAttempt.findFirst({
      where: {
        userId: user.id,
        questionId: id,
        createdAt: { gte: new Date(now.getTime() - DOUBLE_SUBMIT_WINDOW_MS) },
      },
      orderBy: { createdAt: "desc" },
    });

    if (recent && recent.selectedOption === input.selectedOption) {
      const progress = await prisma.questionProgress.findUnique({
        where: { userId_questionId: { userId: user.id, questionId: id } },
      });
      return json({
        correct,
        correctOption: question.correctOption,
        resolution: question.resolution,
        explanation: question.explanation,
        progress,
        duplicated: true,
      });
    }

    const [attempt, progress] = await prisma.$transaction([
      prisma.questionAttempt.create({
        data: { userId: user.id, questionId: id, selectedOption: input.selectedOption, correct },
      }),
      prisma.questionProgress.upsert({
        where: { userId_questionId: { userId: user.id, questionId: id } },
        create: {
          userId: user.id,
          questionId: id,
          attemptCount: 1,
          correct,
          lastSelected: input.selectedOption,
          firstAt: now,
          lastAt: now,
        },
        update: {
          attemptCount: { increment: 1 },
          correct,
          lastSelected: input.selectedOption,
          lastAt: now,
        },
      }),
    ]);

    return json({
      correct,
      correctOption: question.correctOption,
      resolution: question.resolution,
      explanation: question.explanation,
      progress,
      attemptId: attempt.id,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
