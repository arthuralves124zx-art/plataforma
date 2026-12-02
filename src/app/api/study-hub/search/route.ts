import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import { searchStudyHub } from "@/lib/study-hub/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const query = request.nextUrl.searchParams.get("q") ?? "";
    const data = await searchStudyHub(query, user.id);
    return json(data, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    return handleApiError(error);
  }
}
