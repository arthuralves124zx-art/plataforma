import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { assertAiAssistantEnabled } from "@/lib/ai/flags";
import { GeminiError } from "@/lib/ai/gemini";
import { consumeRateLimit, minuteBuckets, tryAcquireTranscriptionSlot } from "@/lib/ai/limits";
import { MATERIAL_PIPELINE_VERSION, type MaterialContext } from "@/lib/ai/material-schema";
import {
  generateMaterialDelta,
  generateStudyMaterial,
  mergeAnalyses,
  mergeStudyMaterials,
} from "@/lib/ai/pipeline";
import { finishTranscriptSchema } from "@/lib/ai/schemas";
import {
  getLessonMeta,
  getLock,
  getTranscriptBundle,
  isMaterialStale,
  markMaterialFailed,
  markMaterialGenerating,
  materialHasContent,
  parseAnalysisJson,
  readStoredMaterial,
  releaseLock,
  saveMaterial,
  serializeMaterial,
  touchLock,
  updateTranscript,
} from "@/lib/ai/store";
import { computeTranscriptHash, coverageEnd, coversDuration } from "@/lib/ai/timestamps";
import { logger } from "@/lib/logger";
import { env } from "@/lib/env";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function shortError(message: string): string {
  return message.slice(0, 500);
}

function transcriptStatus(coverage: { start: number; end: number }[], durationSec: number | null): "completed" | "partial" {
  return coversDuration(coverage, durationSec) ? "completed" : "partial";
}

/** Enfileira a geração de questões sem bloquear a resposta da transcrição. */
function scheduleLessonQuestions(lessonId: string, status: "completed" | "partial"): void {
  if (status !== "completed") return;
  void import("@/lib/questions/generation/lesson-worker")
    .then((module) => module.maybeEnqueueLessonQuestions(lessonId))
    .catch((error) =>
      logger.warn("Não foi possível enfileirar as questões da aula", {
        lessonId,
        error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
      }),
    );
}

/**
 * Finaliza a transcrição e gera/complementa a apostila didática.
 *
 * - Sem material anterior: gera tudo (análise + produção).
 * - Com material anterior e trechos novos: analisa SOMENTE o delta e funde ao
 *   material existente, sem apagar nada (modo "Continuar resumo").
 * - Sem trechos novos: devolve o material atual sem chamar a IA.
 *
 * O status da transcrição só vira `completed` quando a cobertura cobre a aula;
 * caso contrário fica `partial` para permitir continuar depois.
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

    const lesson = await getLessonMeta(input.lessonId);
    if (!lesson) throw new ApiError(404, "Aula não encontrada.");

    const currentHash = computeTranscriptHash(transcript.textFull ?? "", segments);
    const existingMaterial = material && materialHasContent(material) ? readStoredMaterial(material) : null;
    const existingCoverage = existingMaterial?.meta.coverage ?? [];
    const analyzedUntilSec = coverageEnd(existingCoverage);
    const deltaSegments = existingMaterial
      ? segments.filter((segment) => segment.endSec > analyzedUntilSec + 0.25)
      : segments;

    if (
      transcript.status === "completed" &&
      material?.status === "completed" &&
      !isMaterialStale(material, currentHash) &&
      coversDuration(existingCoverage, lesson.durationSec)
    ) {
      return json(
        { cached: true, mode: "cached", status: "completed", stale: false, material: serializeMaterial(material) },
        200,
        { "Cache-Control": "no-store" },
      );
    }

    const releaseCurrentLock = () => releaseLock({ lessonId: input.lessonId, lockedBy: user.id, status: "idle" });

    // Nada novo para analisar: preserva o material e apenas ajusta o status.
    if (existingMaterial && deltaSegments.length === 0 && !isMaterialStale(material, currentHash)) {
      const status = transcriptStatus(existingCoverage, lesson.durationSec);
      await updateTranscript(input.lessonId, {
        status,
        lastError: null,
        completedAt: status === "completed" ? new Date() : null,
      });
      await releaseCurrentLock();
      return json(
        { mode: "no_new_content", status, stale: false, material: serializeMaterial(material!) },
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
      // Reembolsa a cota de rate limit já consumida em consumeRateLimit (linha 130),
      // pois não vamos realizar nenhum processamento.
      const bucket = minuteBuckets.get(user.id);
      if (bucket && bucket.count > 0) bucket.count -= 1;
      throw new ApiError(429, "Muitos processamentos em andamento. Aguarde e tente novamente.");
    }

    await updateTranscript(input.lessonId, { status: "finalizing" });
    await touchLock(input.lessonId, user.id);

    if (!env.GEMINI_API_KEY) {
      const message = "GEMINI_API_KEY não configurada.";
      await updateTranscript(input.lessonId, { status: "partial", lastError: message });
      await markMaterialFailed(input.lessonId, message, env.GEMINI_MODEL);
      await releaseCurrentLock();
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
      await releaseCurrentLock();
      releaseSlot();
      releaseSlot = null;
      return json(
        { status: "partial", stale: false, reason: "empty_transcript", material: null },
        200,
        { "Cache-Control": "no-store" },
      );
    }

    await markMaterialGenerating({
      lessonId: input.lessonId,
      transcriptId: transcript.id,
      model: env.GEMINI_MODEL,
      generatedById: user.id,
    });

    try {
      const incremental = Boolean(existingMaterial && deltaSegments.length > 0);

      if (incremental && existingMaterial) {
        const deltaContext: MaterialContext = {
          lessonTitle: lesson.title,
          lessonDurationSec: lesson.durationSec,
          transcriptId: transcript.id,
          transcriptText: deltaSegments
            .map((segment) => segment.text.trim())
            .filter(Boolean)
            .join(" ")
            .trim(),
          segments: deltaSegments.map((segment) => ({
            id: segment.id,
            seq: segment.seq,
            startSec: segment.startSec,
            endSec: segment.endSec,
            text: segment.text,
          })),
        };

        const delta = await generateMaterialDelta(deltaContext, existingMaterial, { model: env.GEMINI_MODEL });
        const merged = mergeStudyMaterials(existingMaterial, delta.material, {
          lessonTitle: lesson.title,
          transcriptHash: currentHash,
          transcriptChars: fullText.length,
          segmentCount: segments.length,
          analyzedChunks: (existingMaterial.meta.analyzedChunks ?? 0) + delta.analyzedChunks,
          lessonDurationSec: lesson.durationSec,
        });

        const previousAnalysis = parseAnalysisJson(material?.analysisJson ?? null);
        const analysis =
          previousAnalysis && Array.isArray(previousAnalysis.topics) && Array.isArray(previousAnalysis.warnings)
            ? mergeAnalyses([previousAnalysis, delta.analysis])
            : delta.analysis;

        const saved = await saveMaterial({
          lessonId: input.lessonId,
          transcriptId: transcript.id,
          model: env.GEMINI_MODEL,
          status: "completed",
          material: merged,
          analysis,
          transcriptHash: merged.meta.transcriptHash,
          pipelineVersion: MATERIAL_PIPELINE_VERSION,
          generatedById: user.id,
          lastError: null,
        });

        const status = transcriptStatus(merged.meta.coverage, lesson.durationSec);
        await updateTranscript(input.lessonId, {
          status,
          lastError: null,
          completedAt: status === "completed" ? new Date() : null,
        });
        await releaseCurrentLock();
        scheduleLessonQuestions(input.lessonId, status);

        return json(
          { mode: "continued", status, stale: false, material: serializeMaterial(saved) },
          200,
          { "Cache-Control": "no-store" },
        );
      }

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

      const status = transcriptStatus(result.material.meta.coverage, lesson.durationSec);
      await updateTranscript(input.lessonId, {
        status,
        lastError: null,
        completedAt: status === "completed" ? new Date() : null,
      });
      await releaseCurrentLock();
      scheduleLessonQuestions(input.lessonId, status);

      return json(
        { mode: "full", status, stale: false, material: serializeMaterial(saved) },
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
  }
}
