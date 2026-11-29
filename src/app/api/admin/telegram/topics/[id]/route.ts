import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  link: z.string().url().optional(),
  subjectId: z.string().optional(),
  moduleId: z.string().optional(),
  topicId: z.string().nullable().optional(),
  autoImport: z.boolean().optional(),
  manualTopicId: z.string().optional(),
});

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const { id } = await params;
    const input = await parseBody(request, schema);
    const current = await prisma.telegramTopic.findUnique({ where: { id } });
    if (!current) throw new ApiError(404, "Tópico não encontrado.");
    const { manualTopicId, ...data } = input;
    const topic = await prisma.telegramTopic.update({
      where: { id },
      data: {
        ...data,
        ...(manualTopicId !== undefined ? { topicId: manualTopicId || null } : {}),
      },
    });
    return json({ topic });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const { id } = await params;
    await prisma.telegramTopic.delete({ where: { id } });
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
