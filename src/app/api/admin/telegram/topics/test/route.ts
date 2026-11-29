import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { listTopicVideos, resolveTopic } from "@/lib/telegram/client";
import { logger } from "@/lib/logger";

const schema = z.object({
  link: z.string().url(),
  topicId: z.string().nullable().optional(),
  preview: z.boolean().default(true),
  limit: z.number().int().min(1).max(5000).default(50),
});

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const input = await parseBody(request, schema);
    const resolution = await resolveTopic(input.link, input.topicId ? Number(input.topicId) : null);
    if (resolution.isForum && !resolution.topicId) {
      return json({
        ...resolution,
        needsManualSelection: true,
        message: "Tópico não identificado automaticamente. Selecione um dos tópicos listados ou informe o ID manualmente.",
        videos: [],
      });
    }
    const videos = input.preview ? await listTopicVideos(input.link, resolution.topicId, input.limit) : [];
    return json({ ...resolution, needsManualSelection: false, videos });
  } catch (error) {
    logger.warn("Falha ao testar tópico", error);
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, `Não foi possível acessar o tópico: ${error instanceof Error ? error.message.slice(0, 180) : "erro"}`);
  }
}
