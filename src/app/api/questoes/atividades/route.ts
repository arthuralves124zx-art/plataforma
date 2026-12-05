import type { NextRequest } from "next/server";
import { consumeRateLimit } from "@/lib/ai/limits";
import { requireCsrf, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { aiAssistantEnabled, env } from "@/lib/env";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { serializeActivityDetail, serializeActivitySummary } from "@/lib/questions/activities/serialize";
import { providerReadiness } from "@/lib/questions/generation/providers";
import { generateActivityRequestSchema } from "@/lib/questions/generation/schemas";
import { generateQuestionActivity } from "@/lib/questions/generation/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const activityInclude = {
  subject: { select: { id: true, name: true, accent: true } },
  topic: { select: { id: true, name: true } },
  _count: { select: { items: true } },
} as const;

/** Lista as atividades geradas pelo aluno e se a geração está disponível. */
export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const requested = Number(url.searchParams.get("limit"));
    const limit = Number.isFinite(requested) ? Math.min(20, Math.max(1, Math.trunc(requested))) : 8;

    const activities = await prisma.questionActivity.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: activityInclude,
    });

    return json({
      enabled: aiAssistantEnabled(),
      providers: providerReadiness(),
      activities: activities.map(serializeActivitySummary),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Gera uma atividade personalizada com uma única chamada de IA e a persiste. */
export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    if (!aiAssistantEnabled()) throw new ApiError(404, "Geração por IA indisponível.");

    const input = await parseBody(request, generateActivityRequestSchema);
    const max = env.QUESTION_AI_MAX_QUESTIONS;
    if (input.count > max) {
      throw new ApiError(400, `O máximo é ${max} questões por atividade.`);
    }

    const rate = consumeRateLimit(user.id);
    if (!rate.ok) {
      throw new ApiError(429, "Cota de geração por IA atingida. Tente novamente mais tarde.", {
        scope: rate.scope,
        retryAfterMs: rate.retryAfterMs,
      });
    }

    const activity = await generateQuestionActivity({
      userId: user.id,
      subjectId: input.subjectId,
      topicId: input.topicId ?? null,
      difficulty: input.difficulty,
      count: input.count,
    });

    return json({ activity: serializeActivityDetail(activity, false) }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
