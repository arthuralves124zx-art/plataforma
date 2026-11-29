import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { clearSessionCookies, requireCsrf, SESSION_COOKIE, userFromRequest } from "@/lib/auth";
import { sha256 } from "@/lib/crypto";
import { handleApiError, json } from "@/lib/http";

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    const user = await userFromRequest(request);
    const token = request.cookies.get(SESSION_COOKIE)?.value;
    if (token) await prisma.session.deleteMany({ where: { tokenHash: sha256(token) } });
    const response = json({ ok: true, user: user?.name ?? null }, 200, {
      "Cache-Control": "private, no-store",
    });
    return clearSessionCookies(response);
  } catch (error) {
    return handleApiError(error);
  }
}
