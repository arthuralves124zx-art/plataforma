import type { NextRequest } from "next/server";
import { consumeRateLimit } from "@/lib/ai/limits";
import { requireCsrf, requireUser } from "@/lib/auth";
import { aiAssistantEnabled } from "@/lib/env";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { getModuleAvailability } from "@/lib/questions/generation/module-selection";
import { generateModuleQuestions } from "@/lib/questions/generation/lesson-service";
import { moduleFillRequestSchema } from "@/lib/questions/generation/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Gera questões extras para um módulo com pouca cobertura. Só é chamado quando
 * o aluno aceita completar o banco; a seleção de fechamento continua local.
 */
export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    if (!aiAssistantEnabled()) throw new ApiError(404, "Geração por IA indisponível.");

    const input = await parseBody(request, moduleFillRequestSchema);
    const rate = consumeRateLimit(user.id);
    if (!rate.ok) {
      throw new ApiError(429, "Cota de geração por IA atingida. Tente novamente mais tarde.", {
        scope: rate.scope,
        retryAfterMs: rate.retryAfterMs,
      });
    }

    const result = await generateModuleQuestions(input.moduleId, input.count);
    const availability = await getModuleAvailability(input.moduleId);

    return json({ generated: result, availability }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
