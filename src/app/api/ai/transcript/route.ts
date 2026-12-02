import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { assertAiAssistantEnabled } from "@/lib/ai/flags";
import { lessonIdSchema } from "@/lib/ai/schemas";
import {
  getTranscriptBundle,
  isMaterialStale,
  lessonExists,
  parseCoverageJson,
  serializeMaterial,
} from "@/lib/ai/store";
import { computeTranscriptHash } from "@/lib/ai/timestamps";
import { ApiError, handleApiError, json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Estado atual da transcrição/material de uma aula.
 * GET é somente leitura: nunca chama Groq/Gemini e nunca cria registros.
 */
export async function GET(request: NextRequest) {
  try {
    assertAiAssistantEnabled();
    await requireUser(request);

    const parsed = lessonIdSchema.safeParse(request.nextUrl.searchParams.get("lessonId"));
    if (!parsed.success) throw new ApiError(400, "lessonId inválido.");
    const lessonId = parsed.data;

    if (!(await lessonExists(lessonId))) throw new ApiError(404, "Aula não encontrada.");

    const { transcript, segments, material } = await getTranscriptBundle(lessonId);
    const noStore = { "Cache-Control": "no-store" };
    const currentHash = computeTranscriptHash(transcript?.textFull ?? "", segments);
    const stale = material?.status === "completed" ? isMaterialStale(material, currentHash) : false;

    if (!transcript) {
      return json({ status: "idle", stale: false, transcript: null, segments: [], material: null }, 200, noStore);
    }

    return json(
      {
        status: transcript.status,
        stale,
        transcript: {
          id: transcript.id,
          lessonId: transcript.lessonId,
          status: transcript.status,
          language: transcript.language,
          provider: transcript.provider,
          model: transcript.model,
          text: transcript.textFull,
          coverage: parseCoverageJson(transcript.coverageJson),
          lastError: transcript.lastError,
          createdAt: transcript.createdAt,
          updatedAt: transcript.updatedAt,
          completedAt: transcript.completedAt,
        },
        segments: segments.map((segment) => ({
          id: segment.id,
          seq: segment.seq,
          startSec: segment.startSec,
          endSec: segment.endSec,
          text: segment.text,
          isFinal: segment.isFinal,
        })),
        material: material ? serializeMaterial(material) : null,
      },
      200,
      noStore,
    );
  } catch (error) {
    return handleApiError(error);
  }
}
