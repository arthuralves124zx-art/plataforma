import { randomToken } from "@/lib/crypto";
import { CSRF_COOKIE } from "@/lib/auth";
import { appUrl } from "@/lib/env";
import { json } from "@/lib/http";

export async function GET() {
  const csrf = randomToken(24);
  const secure = appUrl.startsWith("https://") ? "; Secure" : "";
  const response = json({ csrf }, 200, { "Cache-Control": "private, no-store" });
  response.headers.append(
    "Set-Cookie",
    `${CSRF_COOKIE}=${csrf}; Max-Age=2592000; Path=/; SameSite=Lax${secure}`,
  );
  return response;
}
