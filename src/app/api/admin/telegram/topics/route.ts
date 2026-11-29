import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { telegramTopicSchema } from "@/lib/validation";
import { resolveTopic } from "@/lib/telegram/client";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    return json({
      topics: await prisma.telegramTopic.findMany({
        orderBy: { createdAt: "desc" },
        include: { subject: true, module: true, _count: { select: { jobs: true } } },
      }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const input = await parseBody(request, telegramTopicSchema);
    const [subject, module] = await Promise.all([
      prisma.subject.findUnique({ where: { id: input.subjectId } }),
      prisma.module.findUnique({ where: { id: input.moduleId } }),
    ]);
    if (!subject || !module || module.subjectId !== subject.id) {
      throw new ApiError(400, "Matéria e módulo não correspondem.");
    }
    const resolved = input.topicId ? await resolveTopic(input.link, Number(input.topicId)) : null;
    const topic = await prisma.telegramTopic.create({
      data: {
        name: input.name,
        link: input.link,
        subjectId: input.subjectId,
        moduleId: input.moduleId,
        topicId: input.topicId ?? resolved?.topicId ?? null,
        groupId: resolved?.chatId ?? "unknown",
        groupTitle: resolved?.chatTitle ?? "",
        topicTitle: resolved?.topicTitle ?? "",
        autoImport: input.autoImport,
        status: resolved ? "verified" : "configured",
      },
    });
    return json({ topic }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
