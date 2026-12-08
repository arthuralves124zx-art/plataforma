import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { assertAiAssistantEnabled } from "@/lib/ai/flags";
import { startTranscriptSchema } from "@/lib/ai/schemas";
import {
  acquireLock,
  getLock,
  getTranscript,
  isFullyCompleted,
  lessonExists,
  nextSeqFor,
  releaseLock,
  resetTranscriptArtifacts,
  startTranscriptRecord,
  touchLock,
} from "@/lib/ai/store";
import { env } from "@/lib/env";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Abre (ou retoma) uma sessão de transcrição para a aula.
 * Não chama Groq nem abre WebSocket: apenas reserva o lock e devolve a sessão.
 */
export async function POST(request: NextRequest) {
  try {
    assertAiAssistantEnabled();
    requireCsrf(request);
    const user = await requireUser(request);
    const input = await parseBody(request, startTranscriptSchema);

    if (!(await lessonExists(input.lessonId))) throw new ApiError(404, "Aula não encontrada.");

    if (!input.restart && (await isFullyCompleted(input.lessonId))) {
      return json({ cached: true, status: "completed" }, 200, { "Cache-Control": "no-store" });
    }

    let existing = await getTranscript(input.lessonId);
    if (existing?.status === "finalizing") {
      throw new ApiError(409, "A transcrição está sendo finalizada. Tente novamente em instantes.");
    }

    // Reaquisição: um lock ativo de OUTRO usuário continua bloqueando. Lock
    // expirado, ou do próprio usuário, permite retomar a sessão (idle/partial/
    // failed e também um `transcribing` interrompido).
    const now = Date.now();
    const lock = await getLock(input.lessonId);
    const lockActive = Boolean(
      lock &&
        lock.status === "locked" &&
        lock.lockedBy &&
        lock.lockExpiresAt &&
        lock.lockExpiresAt.getTime() > now,
    );

    if (lockActive && lock?.lockedBy !== user.id) {
      throw new ApiError(409, "Outra pessoa está transcrevendo esta aula. Tente novamente mais tarde.");
    }

    if (lockActive && lock?.lockedBy === user.id) {
      const touched = await touchLock(input.lessonId, user.id);
      if (!touched) {
        const reacquired = await acquireLock({
          lessonId: input.lessonId,
          kind: "transcript",
          lockedBy: user.id,
        });
        if (!reacquired) {
          throw new ApiError(409, "Outra pessoa está transcrevendo esta aula. Tente novamente mais tarde.");
        }
      }
    } else {
      const locked = await acquireLock({
        lessonId: input.lessonId,
        kind: "transcript",
        lockedBy: user.id,
      });
      if (!locked) {
        throw new ApiError(409, "Outra pessoa está transcrevendo esta aula. Tente novamente mais tarde.");
      }
    }

    try {
      if (input.restart) {
        await resetTranscriptArtifacts(input.lessonId);
        existing = null;
      }
      const transcript = await startTranscriptRecord({
        lessonId: input.lessonId,
        language: input.language,
        model: env.GROQ_MODEL,
        sourceVersion: env.GROQ_MODEL,
      });
      // Continua a numeração mesmo que a transcrição anterior esteja
      // `completed` sem material completo, para nunca sobrescrever segmentos.
      const nextSeq = existing ? await nextSeqFor(existing.id) : 0;

      return json(
        {
          cached: false,
          status: transcript.status,
          sessionId: transcript.id,
          chunkSec: env.AI_CHUNK_SEC,
          nextSeq,
        },
        200,
        { "Cache-Control": "no-store" },
      );
    } catch (error) {
      await releaseLock({ lessonId: input.lessonId, lockedBy: user.id, status: "failed" });
      throw error;
    }
  } catch (error) {
    return handleApiError(error);
  }
}
