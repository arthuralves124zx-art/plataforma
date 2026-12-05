import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { answerActivityRequestSchema } from "@/lib/questions/generation/schemas";
import { parseAlternatives } from "@/lib/questions/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Salva uma resposta sem revelar acerto/erro antes da finalização. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const { id } = await params;
    const input = await parseBody(request, answerActivityRequestSchema);

    const activity = await prisma.questionActivity.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!activity || activity.userId !== user.id) throw new ApiError(404, "Atividade não encontrada.");
    if (activity.status === "completed") throw new ApiError(409, "Esta atividade já foi finalizada.");

    const item = activity.items.find((entry) => entry.position === input.position);
    if (!item) throw new ApiError(400, "Questão inválida para esta atividade.");
    const alternatives = parseAlternatives(item.alternatives);
    if (!alternatives.some((alternative) => alternative.key === input.selectedOption)) {
      throw new ApiError(400, "Alternativa inválida para esta questão.");
    }

    await prisma.questionActivityItem.update({
      where: { activityId_position: { activityId: id, position: input.position } },
      data: {
        selectedOption: input.selectedOption,
        correct: input.selectedOption === item.correctOption,
        answeredAt: new Date(),
      },
    });

    const answeredCount = await prisma.questionActivityItem.count({
      where: { activityId: id, selectedOption: { not: null } },
    });

    return json({ ok: true, answeredCount });
  } catch (error) {
    return handleApiError(error);
  }
}
