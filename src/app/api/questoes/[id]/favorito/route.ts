import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ApiError, handleApiError, json } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const { id } = await params;

    const question = await prisma.question.findUnique({ where: { id }, select: { id: true, status: true } });
    if (!question || question.status !== "approved") throw new ApiError(404, "Questão não encontrada.");

    const key = { userId_questionId: { userId: user.id, questionId: id } };
    const existing = await prisma.questionFavorite.findUnique({ where: key });
    if (existing) {
      await prisma.questionFavorite.delete({ where: key });
      return json({ favorited: false });
    }
    await prisma.questionFavorite.create({ data: { userId: user.id, questionId: id } });
    return json({ favorited: true });
  } catch (error) {
    return handleApiError(error);
  }
}
