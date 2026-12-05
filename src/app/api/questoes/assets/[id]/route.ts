import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ApiError, handleApiError } from "@/lib/http";
import { questionPath } from "@/lib/questions/storage";
import { streamLocalFile } from "@/lib/storage/local";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: NextRequest, assetId: string, headOnly: boolean) {
  try {
    const user = await requireUser(request);
    const asset = await prisma.questionAsset.findUnique({
      where: { id: assetId },
      include: { question: { select: { status: true } } },
    });
    if (!asset || !asset.storageKey) throw new ApiError(404, "Imagem não encontrada.");
    if (asset.question.status !== "approved" && user.role !== "ADMIN") {
      throw new ApiError(404, "Imagem não encontrada.");
    }

    const result = await streamLocalFile(
      questionPath(asset.storageKey),
      request.headers.get("range"),
      asset.mimeType ?? "image/png",
    );
    const length = Math.max(0, result.end - result.start + 1);
    const headers = new Headers({
      "Content-Type": result.contentType || asset.mimeType || "image/png",
      "Content-Length": String(length),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    });
    if (result.status === 206) headers.set("Content-Range", `bytes ${result.start}-${result.end}/${result.total}`);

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

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handle(request, id, false);
}

export async function HEAD(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handle(request, id, true);
}
