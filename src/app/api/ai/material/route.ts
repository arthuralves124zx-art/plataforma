import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { assertAiAssistantEnabled } from "@/lib/ai/flags";
import { lessonIdSchema } from "@/lib/ai/schemas";
import { getMaterial, lessonExists, serializeMaterial } from "@/lib/ai/store";
import { ApiError, handleApiError, json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Devolve o material de estudo apenas quando estiver completed. */
export async function GET(request: NextRequest) {
  try {
    assertAiAssistantEnabled();
    await requireUser(request);

    const parsed = lessonIdSchema.safeParse(request.nextUrl.searchParams.get("lessonId"));
    if (!parsed.success) throw new ApiError(400, "lessonId inválido.");
    const lessonId = parsed.data;

    if (!(await lessonExists(lessonId))) throw new ApiError(404, "Aula não encontrada.");

    const material = await getMaterial(lessonId);
    if (!material || material.status !== "completed") {
      return json({ status: material?.status ?? "idle", material: null }, 200, { "Cache-Control": "no-store" });
    }

    return json({ status: "completed", material: serializeMaterial(material) }, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    return handleApiError(error);
  }
}
