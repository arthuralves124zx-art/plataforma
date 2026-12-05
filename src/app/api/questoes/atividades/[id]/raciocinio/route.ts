import type { NextRequest } from "next/server";
import { assertAiAssistantEnabled } from "@/lib/ai/flags";
import { consumeRateLimit } from "@/lib/ai/limits";
import { requireCsrf, requireUser } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { reasoningRequestSchema } from "@/lib/questions/generation/schemas";
import { generateQuestionReasoning } from "@/lib/questions/generation/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

/** Gera o passo a passo de uma questão finalizada, somente quando solicitado. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    assertAiAssistantEnabled();
    const { id } = await params;
    const input = await parseBody(request, reasoningRequestSchema);

    const rate = consumeRateLimit(user.id);
    if (!rate.ok) {
      throw new ApiError(429, "Cota de geração por IA atingida. Tente novamente mais tarde.", {
        scope: rate.scope,
        retryAfterMs: rate.retryAfterMs,
      });
    }

    const result = await generateQuestionReasoning({
      userId: user.id,
      activityId: id,
      position: input.position,
    });

    return json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
