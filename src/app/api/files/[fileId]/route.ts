import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { ApiError, handleApiError } from "@/lib/http";
import { streamModuleFile } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function contentDisposition(fileName: string): string {
  const ascii = fileName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, "_")
    .replace(/["\\]/g, "_");
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

async function handle(request: NextRequest, fileId: string, headOnly: boolean) {
  try {
    await requireUser(request);
    const file = await prisma.moduleFile.findUnique({ where: { id: fileId } });
    if (!file) throw new ApiError(404, "Material não encontrado.");
    if (file.importStatus !== "ready") throw new ApiError(409, "Material indisponível. Aguarde a importação.");

    const result = await streamModuleFile(file, request.headers.get("range"));
    const length = Math.max(0, result.end - result.start + 1);
    const headers = new Headers({
      "Content-Type": result.contentType || file.mimeType || "application/pdf",
      "Content-Length": String(length),
      "Accept-Ranges": "bytes",
      "Content-Disposition": contentDisposition(file.fileName),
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

export async function GET(request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  return handle(request, fileId, false);
}

export async function HEAD(request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  return handle(request, fileId, true);
}
