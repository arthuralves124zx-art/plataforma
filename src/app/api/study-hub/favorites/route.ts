import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireCsrf, requireUser } from "@/lib/auth";
import { handleApiError, json, parseBody } from "@/lib/http";
import { isFavoriteKind, listFavorites, toggleFavorite } from "@/lib/study-hub/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const toggleSchema = z.object({
  moduleId: z.string().min(1),
  kind: z.string().min(1),
  itemId: z.string().min(1).max(300),
  label: z.string().min(1).max(300),
  context: z.unknown().optional(),
});

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    return json({ favorites: await listFavorites(user.id) }, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const body = await parseBody(request, toggleSchema);
    if (!isFavoriteKind(body.kind)) return json({ error: "Tipo de favorito inválido." }, 400);
    const result = await toggleFavorite({
      userId: user.id,
      moduleId: body.moduleId,
      kind: body.kind,
      itemId: body.itemId,
      label: body.label,
      context: body.context,
    });
    return json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
