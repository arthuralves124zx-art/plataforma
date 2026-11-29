import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { POST as logoutPost } from "../src/app/api/auth/logout/route";
import { CSRF_COOKIE } from "../src/lib/auth";
import { createUser, csrfForLogin, loginAs, makeRequest } from "./helpers";

describe("Endurecimento de segurança", () => {
  it("exige token CSRF antes do login", async () => {
    const response = await loginPost(makeRequest("/api/auth/login", {
      method: "POST",
      body: { identifier: "ninguém@test.local", password: "SenhaForteDeTeste2026!" },
    }));
    expect(response.status).toBe(403);
  });

  it("rejeita corpo que não seja application/json", async () => {
    const csrf = await csrfForLogin();
    const request = new NextRequest("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "text/plain", "x-csrf-token": csrf },
      body: JSON.stringify({ identifier: "ninguém@test.local", password: "SenhaForteDeTeste2026!" }),
    });
    request.cookies.set(CSRF_COOKIE, csrf);
    const response = await loginPost(request);
    expect(response.status).toBe(415);
  });

  it("rejeita requisição cross-site mesmo com token CSRF", async () => {
    const response = await loginPost(makeRequest("/api/auth/login", {
      method: "POST",
      body: { identifier: "ninguém@test.local", password: "SenhaForteDeTeste2026!" },
      csrf: await csrfForLogin(),
      headers: { Origin: "https://site-malicioso.example" },
    }));
    expect(response.status).toBe(403);
  });

  it("exige CSRF também no logout", async () => {
    const email = `logout-${Date.now().toString(36)}@test.local`;
    await createUser(email, "ADMIN");
    const session = await loginAs(email);
    const response = await logoutPost(makeRequest("/api/auth/logout", {
      method: "POST", token: session.token,
    }));
    expect(response.status).toBe(403);
  });
});
