import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { assertAiAssistantEnabled } from "@/lib/ai/flags";
import { GeminiError } from "@/lib/ai/gemini";
import { consumeRateLimit, tryAcquireTranscriptionSlot } from "@/lib/ai/limits";
import { env } from "@/lib/env";
import { handleApiError, json, ApiError } from "@/lib/http";
import { generateModuleMaterial } from "@/lib/study-hub/consolidate";
import { loadModuleSources } from "@/lib/study-hub/sources";
import {
  getModuleDetail,
  getModuleMaterialRow,
  isModuleMaterialStale,
  markModuleMaterialFailed,
  markModuleMaterialGenerating,
  saveModuleMaterial,
  serializeModuleMaterial,
} from "@/lib/study-hub/store";
import { aiAssistantEnabled } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const detail = await getModuleDetail(id, user.id, {
      aiConfigured: Boolean(env.GEMINI_API_KEY),
      aiEnabled: aiAssistantEnabled(),
    });
    if (!detail) throw new ApiError(404, "Módulo não encontrado.");
    return json(detail, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * Consolida os materiais das aulas em uma apostila do módulo. Nunca transcreve
 * áudio: usa apenas os materiais já persistidos pelo Assistente de Estudos.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let releaseSlot: (() => void) | null = null;
  try {
    assertAiAssistantEnabled();
    requireCsrf(request);
    const user = await requireUser(request);
    const { id } = await params;

    const sources = await loadModuleSources(id, user.id);
    if (!sources) throw new ApiError(404, "Módulo não encontrado.");
    if (!sources.processed.length) {
      throw new ApiError(409, "Nenhuma aula deste módulo possui material de estudo completo ainda. Processe ao menos uma aula no Assistente de Estudos.");
    }

    const body = await request.json().catch(() => ({}));
    const force = Boolean(body && typeof body === "object" && (body as { force?: unknown }).force);
    const existing = await getModuleMaterialRow(id);
    const stale = isModuleMaterialStale(existing, sources.sourceHash);
    if (existing?.status === "completed" && !stale && !force) {
      return json(
        { cached: true, status: "completed", stale: false, material: serializeModuleMaterial(existing) },
        200,
        { "Cache-Control": "no-store" },
      );
    }

    if (!env.GEMINI_API_KEY) {
      throw new ApiError(503, "Geração indisponível: GEMINI_API_KEY não configurada.");
    }

    const claimed = await markModuleMaterialGenerating({
      moduleId: id,
      totalLessons: sources.totalLessons,
      completedLessons: sources.processed.length,
      generatedById: user.id,
    });
    if (!claimed) {
      throw new ApiError(409, "A consolidação deste módulo já está em andamento. Tente novamente em instantes.");
    }

    const rate = consumeRateLimit(user.id);
    if (!rate.ok) {
      await markModuleMaterialFailed(id, "Cota gratuita atingida.");
      throw new ApiError(429, "Cota gratuita atingida. Tente novamente mais tarde.", {
        scope: rate.scope,
        retryAfterMs: rate.retryAfterMs,
      });
    }

    releaseSlot = tryAcquireTranscriptionSlot();
    if (!releaseSlot) {
      await markModuleMaterialFailed(id, "Muitos processamentos em andamento.");
      throw new ApiError(429, "Muitos processamentos em andamento. Aguarde e tente novamente.");
    }

    try {
      const result = await generateModuleMaterial(sources, { model: env.GEMINI_MODEL });
      const saved = await saveModuleMaterial({ moduleId: id, material: result.material, generatedById: user.id });
      return json({ cached: false, status: "completed", stale: false, material: saved }, 200, {
        "Cache-Control": "no-store",
      });
    } catch (error) {
      const geminiError = error instanceof GeminiError ? error : null;
      const message = (error instanceof Error ? error.message : "Falha ao consolidar o módulo.").slice(0, 500);
      await markModuleMaterialFailed(id, message);
      if (geminiError?.kind === "config") {
        throw new ApiError(503, "Geração indisponível: GEMINI_API_KEY não configurada.");
      }
      if (geminiError?.status === 429) {
        throw new ApiError(429, "Cota gratuita atingida. Tente novamente mais tarde.");
      }
      if (geminiError?.kind === "timeout") {
        throw new ApiError(504, "A consolidação demorou demais. Tente novamente.");
      }
      throw new ApiError(502, message);
    }
  } catch (error) {
    return handleApiError(error);
  } finally {
    releaseSlot?.();
  }
}
