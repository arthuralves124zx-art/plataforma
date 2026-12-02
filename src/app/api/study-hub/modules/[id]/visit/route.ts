import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireCsrf, requireUser } from "@/lib/auth";
import { handleApiError, json, parseBody } from "@/lib/http";
import { recordModuleAccess } from "@/lib/study-hub/store";
import { MODULE_SECTIONS } from "@/lib/study-hub/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  section: z.enum(MODULE_SECTIONS).default("summary"),
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const { id } = await params;
    const body = await parseBody(request, bodySchema);
    await recordModuleAccess(user.id, id, body.section);
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
