import { NextRequest } from "next/server";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import { getS9MonitorSnapshot } from "@/lib/s9-monitor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store, max-age=0" };

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    return json(await getS9MonitorSnapshot(), 200, noStore);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    return json(await getS9MonitorSnapshot({ force: true }), 200, noStore);
  } catch (error) {
    return handleApiError(error);
  }
}
