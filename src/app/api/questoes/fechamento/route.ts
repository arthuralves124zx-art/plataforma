import type { NextRequest } from "next/server";
import { requireCsrf, requireUser } from "@/lib/auth";
import { aiAssistantEnabled, env } from "@/lib/env";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { serializeActivityDetail } from "@/lib/questions/activities/serialize";
import { getModuleAvailability } from "@/lib/questions/generation/module-selection";
import { createModuleReviewActivity } from "@/lib/questions/generation/module-review";
import { moduleReviewRequestSchema } from "@/lib/questions/generation/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Disponibilidade de questões de fechamento para um módulo. */
export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    void user;
    const moduleId = new URL(request.url).searchParams.get("moduleId")?.trim() ?? "";
    if (!moduleId) throw new ApiError(400, "Informe o módulo.");

    const availability = await getModuleAvailability(moduleId);
    return json({ enabled: aiAssistantEnabled(), availability });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Monta a avaliação de fechamento usando apenas o banco central de questões. */
export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const input = await parseBody(request, moduleReviewRequestSchema);

    const max = env.MODULE_REVIEW_MAX_QUESTIONS;
    if (input.count > max) {
      throw new ApiError(400, `O máximo é ${max} questões por fechamento de módulo.`);
    }

    const activity = await createModuleReviewActivity({
      userId: user.id,
      moduleId: input.moduleId,
      count: input.count,
    });

    return json({ activity: serializeActivityDetail(activity, false) }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
