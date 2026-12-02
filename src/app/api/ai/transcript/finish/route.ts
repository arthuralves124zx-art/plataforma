import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { assertAiAssistantEnabled } from "@/lib/ai/flags";
import { GeminiError, generateStudyMaterial } from "@/lib/ai/gemini";
import { consumeRateLimit, tryAcquireTranscriptionSlot } from "@/lib/ai/limits";
import { finishTranscriptSchema } from "@/lib/ai/schemas";
import {
  getLock,
  getMaterial,
  getTranscript,
  releaseLock,
  saveMaterial,
  serializeMaterial,
  touchLock,
  updateTranscript,
} from "@/lib/ai/store";
import { env } from "@/lib/env";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function shortError(message: string): string {
  return message.slice(0, 500);
}

/**
 * Finaliza a transcrição e gera o material de estudo via Gemini (chamada única).
 * Sem GEMINI_API_KEY o material fica pendente e o status vira partial.
 */
export async function POST(request: NextRequest) {
  let releaseSlot: (() => void) | null = null;
  try {
    assertAiAssistantEnabled();
    requireCsrf(request);
    const user = await requireUser(request);
    const input = await parseBody(request, finishTranscriptSchema);

    const transcript = await getTranscript(input.lessonId);
    if (!transcript || transcript.id !== input.sessionId) {
      throw new ApiError(404, "Sessão de transcrição inválida.");
    }

    const material = await getMaterial(input.lessonId);
    if (transcript.status === "completed" && material?.status === "completed") {
      return json(
        { cached: true, status: "completed", material: material ? serializeMaterial(material) : null },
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
      throw new ApiError(429, "Muitas transcrições em andamento. Aguarde e tente novamente.");
    }

    await updateTranscript(input.lessonId, { status: "finalizing" });
    await touchLock(input.lessonId, user.id);

    if (!env.GEMINI_API_KEY) {
      const message = "GEMINI_API_KEY não configurada.";
      await updateTranscript(input.lessonId, { status: "partial", lastError: message });
      await saveMaterial({
        lessonId: input.lessonId,
        transcriptId: transcript.id,
        model: env.GEMINI_MODEL,
        status: "pending",
        material: null,
      });
      await releaseLock({ lessonId: input.lessonId, lockedBy: user.id, status: "idle" });
      releaseSlot();
      releaseSlot = null;
      return json(
        { status: "partial", reason: "missing_gemini_key", material: null },
        200,
        { "Cache-Control": "no-store" },
      );
    }

    const fullText = transcript.textFull?.trim() ?? "";
    if (!fullText) {
      const message = "Transcrição vazia; nada para resumir.";
      await updateTranscript(input.lessonId, { status: "partial", lastError: message });
      await saveMaterial({
        lessonId: input.lessonId,
        transcriptId: transcript.id,
        model: env.GEMINI_MODEL,
        status: "pending",
        material: null,
      });
      await releaseLock({ lessonId: input.lessonId, lockedBy: user.id, status: "idle" });
      releaseSlot();
      releaseSlot = null;
      return json(
        { status: "partial", reason: "empty_transcript", material: null },
        200,
        { "Cache-Control": "no-store" },
      );
    }

    await saveMaterial({
      lessonId: input.lessonId,
      transcriptId: transcript.id,
      model: env.GEMINI_MODEL,
      status: "generating",
      material: null,
    });

    try {
      const studyMaterial = await generateStudyMaterial(fullText, { model: env.GEMINI_MODEL });
      const saved = await saveMaterial({
        lessonId: input.lessonId,
        transcriptId: transcript.id,
        model: env.GEMINI_MODEL,
        status: "completed",
        material: studyMaterial,
      });
      await updateTranscript(input.lessonId, {
        status: "completed",
        completedAt: new Date(),
        lastError: null,
      });
      await releaseLock({ lessonId: input.lessonId, lockedBy: user.id, status: "idle" });

      return json(
        { status: "completed", material: serializeMaterial(saved) },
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
      await saveMaterial({
        lessonId: input.lessonId,
        transcriptId: transcript.id,
        model: env.GEMINI_MODEL,
        status: definitive ? "failed" : "pending",
        material: null,
      });
      await releaseLock({
        lessonId: input.lessonId,
        lockedBy: user.id,
        status: definitive ? "failed" : "idle",
        lastError: message,
      });

      if (geminiError?.kind === "config") {
        throw new ApiError(503, "Resumo indisponível: GEMINI_API_KEY não configurada.");
      }
      if (geminiError?.status === 429) {
        throw new ApiError(429, "Cota gratuita atingida. Tente novamente mais tarde.");
      }
      if (geminiError?.kind === "timeout") {
        throw new ApiError(504, "A geração do resumo demorou demais. Tente novamente.");
      }
      throw new ApiError(502, message);
    }
  } catch (error) {
    return handleApiError(error);
  } finally {
    releaseSlot?.();
  }
}
