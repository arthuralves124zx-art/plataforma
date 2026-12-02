import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { assertAiAssistantEnabled } from "@/lib/ai/flags";
import { lessonIdSchema } from "@/lib/ai/schemas";
import {
  getLessonMeta,
  getTranscriptBundle,
  isMaterialStale,
  materialHasContent,
  parseCoverageJson,
  readStoredMaterial,
  serializeMaterial,
} from "@/lib/ai/store";
import { computeTranscriptHash, coverageEnd } from "@/lib/ai/timestamps";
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

    const lesson = await getLessonMeta(lessonId);
    if (!lesson) throw new ApiError(404, "Aula não encontrada.");

    const { transcript, segments, material } = await getTranscriptBundle(lessonId);
    const noStore = { "Cache-Control": "no-store" };
    const currentHash = computeTranscriptHash(transcript?.textFull ?? "", segments);
    const stale = material?.status === "completed" ? isMaterialStale(material, currentHash) : false;
    const storedMaterial = material && materialHasContent(material) ? readStoredMaterial(material) : null;
    const materialCoverage = storedMaterial?.meta.coverage ?? [];
    const analyzedUntilSec = storedMaterial ? coverageEnd(materialCoverage) : null;
    const pendingSegmentCount = storedMaterial
      ? segments.filter((segment) => segment.endSec > (analyzedUntilSec ?? 0) + 0.25).length
      : 0;

    if (!transcript) {
      return json(
        {
          status: "idle",
          stale: false,
          lessonDurationSec: lesson?.durationSec ?? null,
          analyzedUntilSec: null,
          materialCoverage: [],
          pendingSegmentCount: 0,
          transcript: null,
          segments: [],
          material: null,
        },
        200,
        noStore,
      );
    }

    return json(
      {
        status: transcript.status,
        stale,
        lessonDurationSec: lesson?.durationSec ?? null,
        analyzedUntilSec,
        materialCoverage,
        pendingSegmentCount,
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
