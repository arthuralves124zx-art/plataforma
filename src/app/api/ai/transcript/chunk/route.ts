import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { assertAiAssistantEnabled } from "@/lib/ai/flags";
import { GroqError, transcribeChunk } from "@/lib/ai/groq";
import { consumeRateLimit, minuteBuckets, tryAcquireTranscriptionSlot } from "@/lib/ai/limits";
import { chunkSchema, decodeAudioBase64 } from "@/lib/ai/schemas";
import {
  appendTranscriptSegment,
  getTranscript,
  isLockHeldBy,
  releaseLock,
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

/** Transcreve um chunk (~30s) via Groq e persiste o segmento. */
export async function POST(request: NextRequest) {
  try {
    assertAiAssistantEnabled();
    requireCsrf(request);
    const user = await requireUser(request);
    const input = await parseBody(request, chunkSchema);

    const transcript = await getTranscript(input.lessonId);
    if (!transcript || transcript.id !== input.sessionId) {
      throw new ApiError(404, "Sessão de transcrição inválida.");
    }
    if (transcript.status === "completed") {
      throw new ApiError(409, "Esta transcrição já foi concluída.");
    }
    if (transcript.status === "finalizing") {
      throw new ApiError(409, "A transcrição está sendo finalizada.");
    }
    if (!(await isLockHeldBy(input.lessonId, user.id))) {
      throw new ApiError(409, "Sessão de transcrição expirada. Inicie novamente.");
    }

    let audio: Buffer;
    try {
      audio = decodeAudioBase64(input.audioBase64, env.AI_MAX_CHUNK_MB * 1024 * 1024);
    } catch {
      throw new ApiError(413, `Áudio acima do limite de ${env.AI_MAX_CHUNK_MB}MB.`);
    }

    if (!env.GROQ_API_KEY) {
      await updateTranscript(input.lessonId, {
        status: "partial",
        lastError: "GROQ_API_KEY não configurada.",
      });
      throw new ApiError(503, "Transcrição indisponível: GROQ_API_KEY não configurada.");
    }

    const rate = consumeRateLimit(user.id);
    if (!rate.ok) {
      throw new ApiError(429, "Cota gratuita atingida. Tente novamente mais tarde.", {
        scope: rate.scope,
        retryAfterMs: rate.retryAfterMs,
      });
    }

    const releaseSlot = tryAcquireTranscriptionSlot();
    if (!releaseSlot) {
      // Reembolsa a cota de rate limit já consumida em consumeRateLimit (linha 62),
      // pois não vamos realizar nenhuma transcrição.
      const bucket = minuteBuckets.get(user.id);
      if (bucket && bucket.count > 0) bucket.count -= 1;
      throw new ApiError(429, "Muitas transcrições em andamento. Aguarde e tente novamente.");
    }

    try {
      const language = transcript.language.split("-")[0] || "pt";
      const result = await transcribeChunk({
        audioBuffer: audio,
        mimeType: input.mimeType,
        language,
        model: env.GROQ_MODEL,
      });

      const saved = await appendTranscriptSegment({
        transcriptId: transcript.id,
        lessonId: input.lessonId,
        seq: input.seq,
        startSec: input.startSec,
        endSec: input.endSec,
        text: result.text,
      });
      await touchLock(input.lessonId, user.id);

      return json(
        {
          ok: true,
          status: saved.status,
          seq: input.seq,
          text: result.text,
          segmentId: saved.segmentId,
          coverage: saved.coverage,
        },
        200,
        { "Cache-Control": "no-store" },
      );
    } catch (error) {
      const groqError = error instanceof GroqError ? error : null;
      const message = shortError(error instanceof Error ? error.message : "Falha ao transcrever o áudio.");
      const definitive = groqError?.status === 401 || groqError?.status === 403;

      await updateTranscript(input.lessonId, {
        status: definitive ? "failed" : "partial",
        lastError: message,
      });
      if (definitive) {
        await releaseLock({ lessonId: input.lessonId, lockedBy: user.id, status: "failed", lastError: message });
      }

      if (groqError?.kind === "config") {
        throw new ApiError(503, "Transcrição indisponível: GROQ_API_KEY não configurada.");
      }
      if (groqError?.status === 429) {
        throw new ApiError(429, "Cota gratuita atingida. Tente novamente mais tarde.");
      }
      if (groqError?.kind === "timeout") {
        throw new ApiError(504, "A transcrição demorou demais. Tente novamente.");
      }
      throw new ApiError(502, message);
    } finally {
      releaseSlot();
    }
  } catch (error) {
    return handleApiError(error);
  }
}
