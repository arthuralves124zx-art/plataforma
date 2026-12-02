import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireCsrf, requireUser } from "@/lib/auth";
import { handleApiError, json, parseBody } from "@/lib/http";
import { saveFlashcardProgress } from "@/lib/study-hub/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  moduleId: z.string().min(1),
  keys: z.array(z.string().min(1).max(300)).max(500).default([]),
  lastKey: z.string().max(300).nullish(),
});

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const body = await parseBody(request, bodySchema);
    const progress = await saveFlashcardProgress({
      userId: user.id,
      moduleId: body.moduleId,
      keys: body.keys,
      lastKey: body.lastKey ?? null,
    });
    return json(progress);
  } catch (error) {
    return handleApiError(error);
  }
}
