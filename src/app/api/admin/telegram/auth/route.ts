import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import {
  cancelTelegramQrLogin,
  disconnectTelegram,
  startTelegramLogin,
  startTelegramQrLogin,
  submitTelegramQrPassword,
  telegramQrStatus,
  telegramStatus,
  verifyTelegramLogin,
} from "@/lib/telegram/client";

const schema = z.object({
  action: z.enum(["start", "verify", "disconnect", "qrStart", "qrStatus", "qrPassword", "qrCancel"]),
  phone: z.string().trim().min(6).max(30).optional(),
  code: z.string().trim().min(4).max(20).optional(),
  password: z.string().trim().min(1).max(200).optional(),
  forceSms: z.boolean().default(false),
});

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const input = await parseBody(request, schema);

    if (input.action === "start") {
      if (!input.phone) throw new ApiError(400, "Informe o número com DDI.");
      const result = await startTelegramLogin(input.phone, input.forceSms);
      return json({ ...result, status: await telegramStatus() });
    }

    if (input.action === "verify") {
      const result = await verifyTelegramLogin({ code: input.code, password: input.password });
      return json({ ...result, status: await telegramStatus() });
    }

    if (input.action === "qrStart") {
      const qr = await startTelegramQrLogin();
      return json({ qr });
    }

    if (input.action === "qrStatus") {
      return json({ qr: telegramQrStatus() });
    }

    if (input.action === "qrPassword") {
      if (!input.password) throw new ApiError(400, "Informe a senha de verificação em duas etapas.");
      return json({ qr: submitTelegramQrPassword(input.password) });
    }

    if (input.action === "qrCancel") {
      return json({ ok: true, qr: cancelTelegramQrLogin() });
    }

    await disconnectTelegram();
    return json({ ok: true, status: await telegramStatus() });
  } catch (error) {
    return handleApiError(error);
  }
}
