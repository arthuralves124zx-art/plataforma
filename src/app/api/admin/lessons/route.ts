import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { lessonSchema } from "@/lib/validation";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const moduleId = new URL(request.url).searchParams.get("moduleId");
    return json({
      lessons: await prisma.lesson.findMany({
        where: moduleId ? { moduleId } : undefined,
        orderBy: [{ position: "asc" }],
        include: { module: { include: { subject: true } } },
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
    const input = await parseBody(request, lessonSchema);
    const module = await prisma.module.findUnique({ where: { id: input.moduleId } });
    if (!module) throw new ApiError(404, "Módulo não encontrado.");
    if (input.storageBackend === "drive" && !input.driveFileId) {
      throw new ApiError(400, "Informe o ID do arquivo no Drive (ou importe pelo Telegram).");
    }
    if (input.storageBackend === "local" && !input.storageKey) {
      throw new ApiError(400, "Informe o caminho do arquivo local.");
    }
    const lesson = await prisma.lesson.create({
      data: {
        ...input,
        sizeBytes: null,
        mimeType: input.storageBackend === "local" ? "video/mp4" : "video/mp4",
        importStatus: "ready",
      },
    });
    return json({ lesson }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
