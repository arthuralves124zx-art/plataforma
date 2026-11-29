import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { handleApiError, json, parseBody } from "@/lib/http";
import { saveTelegramConfig, telegramConfigStatus, telegramStatus } from "@/lib/telegram/client";

const schema = z.object({
  apiId: z.string().trim().regex(/^\d+$/, "API ID deve ser numérico."),
  apiHash: z.string().trim().min(20, "API HASH inválido.").max(100),
});

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    return json({ config: await telegramConfigStatus(), status: await telegramStatus() });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const input = await parseBody(request, schema);
    await saveTelegramConfig(input.apiId, input.apiHash);
    return json({ ok: true, config: await telegramConfigStatus() });
  } catch (error) {
    return handleApiError(error);
  }
}
