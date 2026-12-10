import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { assertAiAssistantEnabled } from "@/lib/ai/flags";
import { GeminiError } from "@/lib/ai/gemini";
import { consumeRateLimit, tryAcquireTranscriptionSlot } from "@/lib/ai/limits";
import { MATERIAL_PIPELINE_VERSION, type MaterialContext } from "@/lib/ai/material-schema";
import { generateStudyMaterial } from "@/lib/ai/pipeline";
import { lessonIdSchema, materialRequestSchema } from "@/lib/ai/schemas";
import {
  acquireLock,
  getLessonMeta,
  getMaterial,
  getTranscriptBundle,
  isMaterialStale,
  lessonExists,
  markMaterialFailed,
  markMaterialGenerating,
  releaseLock,
  saveMaterial,
  serializeMaterial,
} from "@/lib/ai/store";
import { computeTranscriptHash } from "@/lib/ai/timestamps";
import { env } from "@/lib/env";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Devolve o material salvo e sinaliza se ele está desatualizado. */
export async function GET(request: NextRequest) {
  try {
    assertAiAssistantEnabled();
    await requireUser(request);

    const parsed = lessonIdSchema.safeParse(request.nextUrl.searchParams.get("lessonId"));
    if (!parsed.success) throw new ApiError(400, "lessonId inválido.");
    const lessonId = parsed.data;

    if (!(await lessonExists(lessonId))) throw new ApiError(404, "Aula não encontrada.");

    const { transcript, segments, material } = await getTranscriptBundle(lessonId);
    const currentHash = computeTranscriptHash(transcript?.textFull ?? "", segments);
    const stale = isMaterialStale(material, currentHash);

    return json(
      {
        status: material?.status ?? "idle",
        stale: material?.status === "completed" ? stale : false,
        material: material ? serializeMaterial(material) : null,
      },
      200,
      { "Cache-Control": "no-store" },
    );
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * Atualiza/regenera o material a partir da transcrição já salva, sem gravar
 * áudio novamente. É usado pelo botão "Atualizar material" e pelo mecanismo de
 * detecção de material desatualizado.
 */
export async function POST(request: NextRequest) {
  let releaseSlot: (() => void) | null = null;
  let lockOwner: string | null = null;
  let lockLessonId: string | null = null;
  try {
    assertAiAssistantEnabled();
    requireCsrf(request);
    const user = await requireUser(request);
    const input = await parseBody(request, materialRequestSchema);
    const lessonId = input.lessonId;

    const lesson = await getLessonMeta(lessonId);
    if (!lesson) throw new ApiError(404, "Aula não encontrada.");

    const { transcript, segments, material } = await getTranscriptBundle(lessonId);
    const fullText = transcript?.textFull?.trim() ?? "";
    if (!transcript || !fullText) {
      throw new ApiError(409, "Esta aula ainda não tem uma transcrição com conteúdo para gerar o material.");
    }

    const currentHash = computeTranscriptHash(fullText, segments);
    const stale = isMaterialStale(material, currentHash);
    if (material?.status === "completed" && !stale && !input.force) {
      return json(
        { cached: true, status: "completed", stale: false, material: serializeMaterial(material) },
        200,
        { "Cache-Control": "no-store" },
      );
    }

    if (!env.GEMINI_API_KEY) {
      throw new ApiError(503, "Material indisponível: GEMINI_API_KEY não configurada.");
    }

    const locked = await acquireLock({ lessonId, kind: "material", lockedBy: user.id });
    if (!locked) {
      throw new ApiError(409, "O material desta aula já está sendo processado. Tente novamente em instantes.");
    }
    lockOwner = user.id;
    lockLessonId = lessonId;

    const rate = consumeRateLimit(user.id);
    if (!rate.ok) {
      await releaseLock({ lessonId, lockedBy: user.id, status: "idle" });
      lockOwner = null;
      throw new ApiError(429, "Cota gratuita atingida. Tente novamente mais tarde.", {
        scope: rate.scope,
        retryAfterMs: rate.retryAfterMs,
      });
    }

    releaseSlot = tryAcquireTranscriptionSlot();
    if (!releaseSlot) {
      await releaseLock({ lessonId, lockedBy: user.id, status: "idle" });
      lockOwner = null;
      throw new ApiError(429, "Muitos processamentos em andamento. Aguarde e tente novamente.");
    }

    await markMaterialGenerating({
      lessonId,
      transcriptId: transcript.id,
      model: env.GEMINI_MODEL,
      generatedById: user.id,
    });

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

    try {
      const result = await generateStudyMaterial(context, { model: env.GEMINI_MODEL });
      const saved = await saveMaterial({
        lessonId,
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
      void import("@/lib/questions/generation/lesson-worker")
        .then((module) => module.maybeEnqueueLessonQuestions(lessonId))
        .catch((error) => logger.warn("Não foi possível enfileirar as questões da aula", {
          lessonId,
          error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
        }));
      return json(
        { status: "completed", stale: false, material: serializeMaterial(saved) },
        200,
        { "Cache-Control": "no-store" },
      );
    } catch (error) {
      const geminiError = error instanceof GeminiError ? error : null;
      const message = (error instanceof Error ? error.message : "Falha ao gerar o material.").slice(0, 500);
      await markMaterialFailed(lessonId, message, env.GEMINI_MODEL);

      if (geminiError?.kind === "config") {
        throw new ApiError(503, "Material indisponível: GEMINI_API_KEY não configurada.");
      }
      if (geminiError?.status === 429) {
        throw new ApiError(429, "Cota gratuita atingida. Tente novamente mais tarde.");
      }
      if (geminiError?.status === 503) {
        throw new ApiError(503, "O provedor de IA está sobrecarregado agora. Tente novamente em instantes.");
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
    if (lockOwner && lockLessonId) {
      await releaseLock({ lessonId: lockLessonId, lockedBy: lockOwner, status: "idle" }).catch(() => {});
    }
  }
}
