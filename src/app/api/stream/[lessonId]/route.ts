import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { ApiError, handleApiError } from "@/lib/http";
import { streamLesson } from "@/lib/storage";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: NextRequest, lessonId: string, headOnly: boolean) {
  try {
    await requireUser(request);
    const lesson = await prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!lesson) throw new ApiError(404, "Aula não encontrada.");
    if (lesson.importStatus !== "ready") throw new ApiError(409, "Vídeo indisponível. Aguarde a importação.");
    if (!lesson.driveFileId && lesson.storageBackend !== "local") {
      throw new ApiError(409, "Vídeo indisponível. Aguarde a importação.");
    }

    const result = await streamLesson(lesson, request.headers.get("range"));
    const length = Math.max(0, result.end - result.start + 1);
    const headers = new Headers({
      "Content-Type": result.contentType,
      "Content-Length": String(length),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    });
    if (result.status === 206) {
      headers.set("Content-Range", `bytes ${result.start}-${result.end}/${result.total}`);
    }
    if (result.etag) headers.set("ETag", result.etag);

    if (headOnly) return new Response(null, { status: result.status, headers });

    const body = result.body;
    request.signal.addEventListener("abort", () => {
      void body.cancel().catch(() => undefined);
    });
    return new Response(body, { status: result.status, headers });
  } catch (error) {
    if (error instanceof ApiError && error.status === 416 && error.details) {
      const contentRange = (error.details as { contentRange?: string }).contentRange;
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": contentRange ?? "bytes */0", "Accept-Ranges": "bytes" },
      });
    }
    return handleApiError(error);
  }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = await params;
  return handle(request, lessonId, false);
}

export async function HEAD(request: NextRequest, { params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = await params;
  return handle(request, lessonId, true);
}
