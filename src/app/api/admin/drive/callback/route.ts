import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { userFromRequest } from "@/lib/auth";
import { decrypt, safeEqual } from "@/lib/crypto";
import { isProd } from "@/lib/env";
import { makeOAuthClient, saveTokens } from "@/lib/storage/drive";
import { logger } from "@/lib/logger";

export async function GET(request: NextRequest) {
  const user = await userFromRequest(request);
  if (!user || user.role !== "ADMIN") return NextResponse.redirect(new URL("/login", request.url));

  const params = new URL(request.url).searchParams;
  const code = params.get("code");
  const state = params.get("state");
  const expected = request.cookies.get("lumina_oauth_state")?.value;
  const verifier = request.cookies.get("lumina_oauth_verifier")?.value;
  const failure = (reason: string) => {
    const response = NextResponse.redirect(new URL(`/admin/integracoes?error=${reason}`, request.url));
    clearCookies(response);
    return response;
  };
  if (!code || !state || !expected || !safeEqual(state, expected)) return failure("invalid_state");
  if (!verifier) return failure("missing_verifier");

  try {
    const auth = await makeOAuthClient();
    const { tokens } = await auth.getToken({ code, codeVerifier: verifier });
    await saveTokens(tokens as Record<string, unknown>);
    logger.info("Google Drive conectado", { adminId: user.id });
    const response = NextResponse.redirect(new URL("/admin/integracoes?connected=1", request.url));
    clearCookies(response);
    return response;
  } catch (error) {
    logger.error("Falha no callback OAuth", error);
    return failure("oauth_failed");
  }
}

function clearCookies(response: NextResponse) {
  const secure = isProd ? "; Secure" : "";
  response.headers.append("Set-Cookie", `lumina_oauth_state=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure}`);
  response.headers.append("Set-Cookie", `lumina_oauth_verifier=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure}`);
}

/** Usado apenas internamente para decodificar tokens cifrados em diagnósticos. */
export async function readTokenForDiagnostic() {
  const row = await prisma.credential.findUnique({ where: { provider_key: { provider: "google", key: "tokens" } } });
  return row ? Boolean(decrypt(row.value)) : false;
}
