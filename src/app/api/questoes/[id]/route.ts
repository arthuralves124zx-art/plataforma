import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ApiError, handleApiError, json } from "@/lib/http";
import { parseAlternatives } from "@/lib/questions/schemas";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const question = await prisma.question.findUnique({
      where: { id },
      include: {
        subject: { select: { id: true, name: true, slug: true, accent: true } },
        topic: { select: { id: true, name: true, parentId: true } },
        institution: { select: { id: true, name: true } },
        exam: { select: { id: true, name: true, year: true } },
        assets: { orderBy: { position: "asc" } },
        progress: { where: { userId: user.id } },
        favorites: { where: { userId: user.id }, select: { id: true } },
      },
    });
    if (!question || question.status !== "approved") throw new ApiError(404, "Questão não encontrada.");

    const progress = question.progress[0] ?? null;
    const answered = Boolean(progress);
    const alternatives = parseAlternatives(question.alternatives);

    return json({
      question: {
        id: question.id,
        statement: question.statement,
        alternatives,
        difficulty: question.difficulty,
        origin: question.origin,
        year: question.year,
        originalNumber: question.originalNumber,
        subject: question.subject,
        topic: question.topic,
        institution: question.institution,
        exam: question.exam,
        assets: question.assets,
        answered,
        progress,
        favorited: question.favorites.length > 0,
        // O gabarito/resolução só é exposto depois que o aluno responde.
        correctOption: answered ? question.correctOption : null,
        resolution: answered ? question.resolution : null,
        explanation: answered ? question.explanation : null,
        simpleExplanation: answered ? question.simpleExplanation : null,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
