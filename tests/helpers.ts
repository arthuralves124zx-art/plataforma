import { NextRequest } from "next/server";
import { hash } from "@node-rs/argon2";
import { prisma } from "../src/lib/db";
import { CSRF_COOKIE, SESSION_COOKIE } from "../src/lib/auth";

export async function createUser(email: string, role: "ADMIN" | "STUDENT" = "STUDENT", password = "SenhaForteDeTeste2026!") {
  return prisma.user.create({
    data: { name: email.split("@")[0]!, email, passwordHash: await hash(password), role },
  });
}

export function makeRequest(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
    csrf?: string;
    headers?: Record<string, string>;
  } = {},
) {
  const headers = new Headers(options.headers);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (options.csrf) headers.set("x-csrf-token", options.csrf);
  const request = new NextRequest(new URL(url, "http://localhost:3000"), {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  if (options.token) request.cookies.set(SESSION_COOKIE, options.token);
  if (options.csrf) request.cookies.set(CSRF_COOKIE, options.csrf);
  return request;
}

export function cookiesFrom(response: Response) {
  const values = (response.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  const raw = values.length ? values : (response.headers.get("set-cookie") ?? "").split(/,(?=\s*lumina_)/);
  const find = (name: string) => {
    for (const line of raw) {
      const match = new RegExp(`(?:^|,\\s*)${name}=([^;]+)`).exec(line);
      if (match) return match[1]!;
    }
    return null;
  };
  return { token: find(SESSION_COOKIE), csrf: find(CSRF_COOKIE) };
}

export async function enableStudentLogin() {
  await prisma.credential.upsert({
    where: { provider_key: { provider: "app", key: "student_login_enabled" } },
    create: { provider: "app", key: "student_login_enabled", value: "true" },
    update: { value: "true" },
  });
}

export async function csrfForLogin(): Promise<string> {
  const { GET } = await import("../src/app/api/auth/csrf/route");
  const cookies = cookiesFrom(await GET());
  if (!cookies.csrf) throw new Error("Cookie CSRF não retornado.");
  return cookies.csrf;
}

export async function loginAs(email: string, password = "SenhaForteDeTeste2026!"): Promise<{ token: string; csrf: string }> {
  const { POST } = await import("../src/app/api/auth/login/route");
  const response = await POST(makeRequest("/api/auth/login", {
    method: "POST", body: { identifier: email, password }, csrf: await csrfForLogin(),
  }));
  if (response.status !== 200) throw new Error(`Falha ao autenticar ${email}: ${await response.text()}`);
  const cookies = cookiesFrom(response);
  if (!cookies.token || !cookies.csrf) throw new Error("Cookies de sessão não retornados.");
  return { token: cookies.token, csrf: cookies.csrf };
}
