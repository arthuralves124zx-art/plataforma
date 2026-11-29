import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { cancelImport, enqueueImport, retryImport } from "@/lib/importer/worker";

const schema = z.object({
  action: z.enum(["enqueue", "cancel", "retry"]).default("enqueue"),
  topicId: z.string().optional(),
  jobId: z.string().optional(),
  forceRedownload: z.boolean().default(false),
  kind: z.enum(["video", "pdf"]).default("video"),
});

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    return json({
      jobs: await prisma.importJob.findMany({
        orderBy: { createdAt: "desc" },
        take: 500,
        include: {
          topic: { select: { name: true, link: true } },
          items: { orderBy: { createdAt: "asc" }, take: 200 },
        },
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
    const input = await parseBody(request, schema);
    if (input.action === "cancel") {
      if (!input.jobId) throw new ApiError(400, "Informe jobId.");
      return json(await cancelImport(input.jobId));
    }
    if (input.action === "retry") {
      if (!input.jobId) throw new ApiError(400, "Informe jobId.");
      return json(await retryImport(input.jobId));
    }
    if (!input.topicId) throw new ApiError(400, "Selecione um tópico configurado para importar.");
    const pending = await prisma.importJob.findFirst({
      where: {
        telegramTopicId: input.topicId,
        kind: input.kind,
        status: { in: ["queued", "running"] },
      },
      select: { id: true },
    });
    if (pending) throw new ApiError(409, "Já existe uma importação deste tipo em andamento para este tópico.");
    const job = await enqueueImport({
      topicId: input.topicId,
      forceRedownload: input.forceRedownload,
      kind: input.kind,
      label: input.topicId ? undefined : "Importação manual",
    });
    return json({ job }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
