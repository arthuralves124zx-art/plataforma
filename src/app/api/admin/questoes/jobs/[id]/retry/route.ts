import type { NextRequest } from "next/server";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import { retryQuestionImport } from "@/lib/questions/importer/worker";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const { id } = await params;
    return json(await retryQuestionImport(id));
  } catch (error) {
    return handleApiError(error);
  }
}
