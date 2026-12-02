import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import { listModuleCards } from "@/lib/study-hub/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const params = request.nextUrl.searchParams;
    const sort = params.get("sort");
    const data = await listModuleCards(user.id, {
      query: params.get("q") ?? undefined,
      subjectId: params.get("subject") ?? undefined,
      sort: sort === "name" || sort === "progress" || sort === "materials" ? sort : "recent",
      onlyWithMaterials: params.get("materials") === "1",
    });
    return json(data, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    return handleApiError(error);
  }
}
