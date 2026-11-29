import { NextRequest } from "next/server";
import { verify } from "@node-rs/argon2";
import { prisma } from "@/lib/db";
import { applySessionCookies, assertLoginRateLimit, createSession, requireLoginCsrf, userFromRequest } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { DUMMY_PASSWORD_HASH } from "@/lib/passwords";
import { loginSchema } from "@/lib/validation";
import { logger } from "@/lib/logger";

export async function POST(request: NextRequest) {
  try {
    requireLoginCsrf(request);
    const { identifier, password } = await parseBody(request, loginSchema);
    assertLoginRateLimit(request, identifier);

    const user = await prisma.user.findFirst({
      where: { OR: [{ email: identifier.toLowerCase() }, { name: identifier }] },
    });
    // Hash dummy com os mesmos parâmetros dos hashes reais: mesmo custo para usuário inexistente.
    let valid = false;
    try {
      valid = await verify(user?.passwordHash ?? DUMMY_PASSWORD_HASH, password);
    } catch {
      valid = false;
    }
    if (!user || !valid) throw new ApiError(401, "Usuário ou senha incorretos.");
    if (user.role !== "ADMIN") {
      const allowed = await prisma.credential.findUnique({
        where: { provider_key: { provider: "app", key: "student_login_enabled" } },
      });
      if (allowed?.value !== "true") throw new ApiError(403, "Acesso restrito a administradores.");
    }

    const { token, csrf } = await createSession(user.id);
    const response = json({ ok: true, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
    logger.info("Login realizado", { userId: user.id });
    return applySessionCookies(response, token, csrf);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function GET(request: NextRequest) {
  const user = await userFromRequest(request);
  return json({ user, csrf: request.cookies.get("lumina_csrf")?.value ?? null }, 200, {
    "Cache-Control": "private, no-store",
  });
}
