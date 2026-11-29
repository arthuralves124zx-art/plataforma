import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { getDriveClient } from "@/lib/storage/drive";

const schema = z.object({ fileId: z.string().min(3).max(200) });

/** Verificação técnica real: solicita 1 byte e confere se o Drive responde 206. */
export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const { fileId } = await parseBody(request, schema);
    const drive = await getDriveClient();
    const response = (await drive.files.get(
      { fileId, alt: "media" },
      { responseType: "stream", headers: { Range: "bytes=0-0" } },
    )) as unknown as { status?: number; headers?: Record<string, string>; data: { destroy: () => void } };
    const supported = response.status === 206;
    response.data.destroy();
    return json({
      supported,
      status: response.status ?? null,
      contentRange: response.headers?.["content-range"] ?? null,
      message: supported
        ? "Google Drive respondeu HTTP 206 com Content-Range: streaming parcial confirmado."
        : "Google Drive respondeu 200. O backend ativará cache local para garantir seek.",
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, `Verificação falhou: ${error instanceof Error ? error.message.slice(0, 180) : "erro"}`);
  }
}
