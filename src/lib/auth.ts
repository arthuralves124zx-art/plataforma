import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "./db";
import { ApiError } from "./http";
import { randomToken, safeEqual, sha256 } from "./crypto";
import { appUrl } from "./env";
import { clientIp, rateLimit } from "./rate-limit";

export const SESSION_COOKIE = "lumina_session";
export const CSRF_COOKIE = "lumina_csrf";
const SESSION_DAYS = 30;
const MAX_AGE = SESSION_DAYS * 86400;
// secure cookie depende do protocolo configurado (HTTPS em produção com domínio).
const secureCookies = appUrl.startsWith("https://");

export type AuthUser = {
  id: string;
  name: string;
  email: string;
  role: string;
};

function serializeCookie(name: string, value: string, httpOnly: boolean, maxAge = MAX_AGE) {
  return `${name}=${value}; Max-Age=${maxAge}; Path=/; SameSite=Lax${httpOnly ? "; HttpOnly" : ""}${secureCookies ? "; Secure" : ""}`;
}

export async function createSession(userId: string) {
  const token = randomToken(32);
  const csrf = randomToken(24);
  await prisma.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000),
    },
  });
  return { token, csrf };
}

export function applySessionCookies(response: Response, token: string, csrf: string) {
  response.headers.append("Set-Cookie", serializeCookie(SESSION_COOKIE, token, true));
  response.headers.append("Set-Cookie", serializeCookie(CSRF_COOKIE, csrf, false));
  return response;
}

export function clearSessionCookies(response: Response) {
  response.headers.append("Set-Cookie", serializeCookie(SESSION_COOKIE, "", true, 0));
  response.headers.append("Set-Cookie", serializeCookie(CSRF_COOKIE, "", false, 0));
  return response;
}

export async function userFromToken(token: string | undefined): Promise<AuthUser | null> {
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: true },
  });
  if (!session || session.expiresAt < new Date()) return null;
  return {
    id: session.user.id,
    name: session.user.name,
    email: session.user.email,
    role: session.user.role,
  };
}

export async function userFromRequest(request: Request): Promise<AuthUser | null> {
  const token = (request as NextRequest).cookies?.get(SESSION_COOKIE)?.value;
  return userFromToken(token);
}

export async function currentUser(): Promise<AuthUser | null> {
  const store = await cookies();
  return userFromToken(store.get(SESSION_COOKIE)?.value);
}

export async function requireUser(request?: Request): Promise<AuthUser> {
  const user = request ? await userFromRequest(request) : await currentUser();
  if (!user) throw new ApiError(401, "Sessão expirada. Entre novamente.");
  return user;
}

export async function requireAdmin(request?: Request): Promise<AuthUser> {
  const user = await requireUser(request);
  if (user.role !== "ADMIN") throw new ApiError(403, "Acesso restrito a administradores.");
  return user;
}

function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(appUrl).origin) {
    throw new ApiError(403, "Origem da requisição não autorizada.");
  }
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    throw new ApiError(403, "Origem da requisição não autorizada.");
  }
}

/** Double-submit cookie + checagem de origem para todas as mutações. */
export function requireCsrf(request: Request) {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
  assertSameOrigin(request);
  const req = request as NextRequest;
  const cookieToken = req.cookies?.get(CSRF_COOKIE)?.value;
  const headerToken = request.headers.get("x-csrf-token");
  if (!cookieToken || !headerToken || !safeEqual(cookieToken, headerToken)) {
    throw new ApiError(403, "Token CSRF inválido. Recarregue a página.");
  }
}

/** No login não há sessão ainda, mas o cookie CSRF deve ter sido obtido antes do POST. */
export function requireLoginCsrf(request: Request) {
  assertSameOrigin(request);
  const req = request as NextRequest;
  const cookieToken = req.cookies?.get(CSRF_COOKIE)?.value;
  const headerToken = request.headers.get("x-csrf-token");
  if (!cookieToken || !headerToken || !safeEqual(cookieToken, headerToken)) {
    throw new ApiError(403, "Token CSRF inválido. Recarregue a página de login.");
  }
}

export function assertLoginRateLimit(request: Request, identifier: string) {
  const ip = clientIp(request);
  const normalized = identifier.toLowerCase().slice(0, 120);
  const checks = [
    { key: `login:ip-id:${ip}:${normalized}`, limit: 8 },
    { key: `login:id:${normalized}`, limit: 20 },
    { key: `login:ip:${ip}`, limit: 60 },
  ];
  for (const check of checks) {
    if (!rateLimit(check.key, check.limit, 15 * 60_000).ok) {
      throw new ApiError(429, "Muitas tentativas. Aguarde alguns minutos.");
    }
  }
}
