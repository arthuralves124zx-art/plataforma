import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { assertAiAssistantEnabled } from "@/lib/ai/flags";
import { GeminiError } from "@/lib/ai/gemini";
import { consumeRateLimit, tryAcquireTranscriptionSlot } from "@/lib/ai/limits";
import { MATERIAL_PIPELINE_VERSION, type MaterialContext } from "@/lib/ai/material-schema";
import { generateStudyMaterial } from "@/lib/ai/pipeline";
import { finishTranscriptSchema } from "@/lib/ai/schemas";
import {
  getLessonMeta,
  getLock,
  getTranscriptBundle,
  isMaterialStale,
  markMaterialFailed,
  markMaterialGenerating,
  releaseLock,
  saveMaterial,
  serializeMaterial,
  touchLock,
  updateTranscript,
} from "@/lib/ai/store";
import { computeTranscriptHash } from "@/lib/ai/timestamps";
import { env } from "@/lib/env";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function shortError(message: string): string {
  return message.slice(0, 500);
}

/**
 * Finaliza a transcrição e gera a apostila didática (análise + produção).
 * Sem GEMINI_API_KEY o material fica pendente e o status vira partial.
 */
export async function POST(request: NextRequest) {
  let releaseSlot: (() => void) | null = null;
  try {
    assertAiAssistantEnabled();
    requireCsrf(request);
    const user = await requireUser(request);
    const input = await parseBody(request, finishTranscriptSchema);

    const { transcript, segments, material } = await getTranscriptBundle(input.lessonId);
    if (!transcript || transcript.id !== input.sessionId) {
      throw new ApiError(404, "Sessão de transcrição inválida.");
    }

    const currentHash = computeTranscriptHash(transcript.textFull ?? "", segments);
    if (
      transcript.status === "completed" &&
      material?.status === "completed" &&
      !isMaterialStale(material, currentHash)
    ) {
      return json(
        { cached: true, status: "completed", stale: false, material: serializeMaterial(material) },
        200,
        { "Cache-Control": "no-store" },
      );
    }

    const lock = await getLock(input.lessonId);
    if (!lock || lock.lockedBy !== user.id) {
      throw new ApiError(409, "Sessão de transcrição expirada. Inicie novamente.");
    }

    const rate = consumeRateLimit(user.id);
    if (!rate.ok) {
      throw new ApiError(429, "Cota gratuita atingida. Tente novamente mais tarde.", {
        scope: rate.scope,
        retryAfterMs: rate.retryAfterMs,
      });
    }

    releaseSlot = tryAcquireTranscriptionSlot();
    if (!releaseSlot) {
      throw new ApiError(429, "Muitos processamentos em andamento. Aguarde e tente novamente.");
    }

    await updateTranscript(input.lessonId, { status: "finalizing" });
    await touchLock(input.lessonId, user.id);

    if (!env.GEMINI_API_KEY) {
      const message = "GEMINI_API_KEY não configurada.";
      await updateTranscript(input.lessonId, { status: "partial", lastError: message });
      await markMaterialFailed(input.lessonId, message, env.GEMINI_MODEL);
      await releaseLock({ lessonId: input.lessonId, lockedBy: user.id, status: "idle" });
      releaseSlot();
      releaseSlot = null;
      return json(
        { status: "partial", stale: false, reason: "missing_gemini_key", material: null },
        200,
        { "Cache-Control": "no-store" },
      );
    }

    const fullText = transcript.textFull?.trim() ?? "";
    if (!fullText) {
      const message = "Transcrição vazia; nada para resumir.";
      await updateTranscript(input.lessonId, { status: "partial", lastError: message });
      await markMaterialFailed(input.lessonId, message, env.GEMINI_MODEL);
      await releaseLock({ lessonId: input.lessonId, lockedBy: user.id, status: "idle" });
      releaseSlot();
      releaseSlot = null;
      return json(
        { status: "partial", stale: false, reason: "empty_transcript", material: null },
        200,
        { "Cache-Control": "no-store" },
      );
    }

    const lesson = await getLessonMeta(input.lessonId);
    if (!lesson) throw new ApiError(404, "Aula não encontrada.");

    await markMaterialGenerating({
      lessonId: input.lessonId,
      transcriptId: transcript.id,
      model: env.GEMINI_MODEL,
      generatedById: user.id,
    });

    try {
      const context: MaterialContext = {
        lessonTitle: lesson.title,
        lessonDurationSec: lesson.durationSec,
        transcriptId: transcript.id,
        transcriptText: fullText,
        segments: segments.map((segment) => ({
          id: segment.id,
          seq: segment.seq,
          startSec: segment.startSec,
          endSec: segment.endSec,
          text: segment.text,
        })),
      };

      const result = await generateStudyMaterial(context, { model: env.GEMINI_MODEL });
      const saved = await saveMaterial({
        lessonId: input.lessonId,
        transcriptId: transcript.id,
        model: env.GEMINI_MODEL,
        status: "completed",
        material: result.material,
        analysis: result.analysis,
        transcriptHash: result.material.meta.transcriptHash,
        pipelineVersion: MATERIAL_PIPELINE_VERSION,
        generatedById: user.id,
        lastError: null,
      });
      await updateTranscript(input.lessonId, {
        status: "completed",
        completedAt: new Date(),
        lastError: null,
      });
      await releaseLock({ lessonId: input.lessonId, lockedBy: user.id, status: "idle" });

      return json(
        { status: "completed", stale: false, material: serializeMaterial(saved) },
        200,
        { "Cache-Control": "no-store" },
      );
    } catch (error) {
      const geminiError = error instanceof GeminiError ? error : null;
      const message = shortError(error instanceof Error ? error.message : "Falha ao gerar o material.");
      const definitive = geminiError?.status === 401 || geminiError?.status === 403;

      await updateTranscript(input.lessonId, {
        status: definitive ? "failed" : "partial",
        lastError: message,
      });
      await markMaterialFailed(input.lessonId, message, env.GEMINI_MODEL);
      await releaseLock({
        lessonId: input.lessonId,
        lockedBy: user.id,
        status: definitive ? "failed" : "idle",
        lastError: message,
      });

      if (geminiError?.kind === "config") {
        throw new ApiError(503, "Material indisponível: GEMINI_API_KEY não configurada.");
      }
      if (geminiError?.status === 429) {
        throw new ApiError(429, "Cota gratuita atingida. Tente novamente mais tarde.");
      }
      if (geminiError?.kind === "timeout") {
        throw new ApiError(504, "A geração do material demorou demais. Tente novamente.");
      }
      throw new ApiError(502, message);
    }
  } catch (error) {
    return handleApiError(error);
  } finally {
    releaseSlot?.();
  }
}
