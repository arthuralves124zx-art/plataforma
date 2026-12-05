import type { NextRequest } from "next/server";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ApiError, handleApiError, json } from "@/lib/http";
import { serializeQuestion } from "@/lib/questions/schemas";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    await requireAdmin(request);
    const { id } = await params;
    const job = await prisma.questionImportJob.findUnique({
      where: { id },
      include: {
        institution: true,
        exam: true,
        items: {
          orderBy: [{ number: "asc" }, { createdAt: "asc" }],
          take: 500,
          include: {
            question: {
              select: {
                id: true,
                statement: true,
                alternatives: true,
                correctOption: true,
                status: true,
                needsReview: true,
                reviewReason: true,
                originalNumber: true,
                subject: { select: { id: true, name: true } },
                topic: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
    });
    if (!job) throw new ApiError(404, "Importação não encontrada.");
    return json({
      job: {
        ...job,
        items: job.items.map((item) => ({
          ...item,
          question: item.question ? serializeQuestion(item.question) : null,
        })),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const { id } = await params;
    const job = await prisma.questionImportJob.findUnique({ where: { id }, select: { status: true } });
    if (!job) throw new ApiError(404, "Importação não encontrada.");
    if (job.status === "running" || job.status === "queued") {
      throw new ApiError(409, "Cancele a importação antes de removê-la do histórico.");
    }
    await prisma.questionImportJob.delete({ where: { id } });
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
