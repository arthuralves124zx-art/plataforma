import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { ApiError, handleApiError, json } from "@/lib/http";
import { getLessonMaterialForHub } from "@/lib/study-hub/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; lessonId: string }> },
) {
  try {
    await requireUser(request);
    const { id, lessonId } = await params;
    const data = await getLessonMaterialForHub(id, lessonId);
    if (!data) throw new ApiError(404, "Aula não encontrada neste módulo.");
    return json(data, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    return handleApiError(error);
  }
}
