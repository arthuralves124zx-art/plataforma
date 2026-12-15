import type { NextRequest } from "next/server";
import { requireCsrf, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError, json, parseBody } from "@/lib/http";
import { batchApproveSchema } from "@/lib/questions/schemas";

/**
 * Aprova várias questões de uma só vez.
 *
 * Regras de aprovação (mesmas do PATCH individual):
 * - exige gabarito (`correctOption`) preenchido;
 * - exige matéria (`subjectId`) preenchida.
 *
 * Questões que não atendem aos requisitos são relatadas em `skipped` com o
 * motivo, sem impedir a aprovação das demais. Nada é apagado.
 */
export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const body = await parseBody(request, batchApproveSchema);

    const ids = [...new Set(body.questionIds)];
    const questions = await prisma.question.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        status: true,
        correctOption: true,
        subjectId: true,
        statement: true,
      },
    });

    const found = new Map(questions.map((question) => [question.id, question]));
    const approved: string[] = [];
    const skipped: Array<{ id: string; reason: string }> = [];
    const notFound: string[] = [];

    const data: { status: string; needsReview: boolean; reviewReason: string | null } = {
      status: "approved",
      needsReview: false,
      reviewReason: null,
    };

    for (const id of ids) {
      const question = found.get(id);
      if (!question) {
        notFound.push(id);
        continue;
      }
      if (!question.correctOption) {
        skipped.push({ id, reason: "Gabarito não informado." });
        continue;
      }
      if (!question.subjectId) {
        skipped.push({ id, reason: "Matéria não classificada." });
        continue;
      }

      await prisma.question.update({
        where: { id },
        data,
      });
      approved.push(id);
    }

    return json(
      {
        approved,
        skipped,
        notFound,
        approvedCount: approved.length,
      },
      200,
    );
  } catch (error) {
    return handleApiError(error);
  }
}
