import { NextRequest } from "next/server";
import { CodeChallengeMethod } from "google-auth-library";
import { requireAdmin } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import { hmac, randomToken } from "@/lib/crypto";
import { appUrl, getAppSecret, isProd } from "@/lib/env";
import { makeOAuthClient } from "@/lib/storage/drive";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const auth = await makeOAuthClient();
    const state = randomToken(16);
    const { codeVerifier, codeChallenge } = await auth.generateCodeVerifierAsync();
    if (!codeChallenge) throw new Error("Não foi possível gerar a verificação PKCE.");
    const url = auth.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: ["https://www.googleapis.com/auth/drive.file", "https://www.googleapis.com/auth/drive.readonly"],
      state,
      code_challenge: codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
    });
    const response = json({ url });
    const cookieOptions = `; Max-Age=600; Path=/; HttpOnly; SameSite=Lax${isProd ? "; Secure" : ""}`;
    response.headers.append("Set-Cookie", `lumina_oauth_state=${state}${cookieOptions}`);
    response.headers.append("Set-Cookie", `lumina_oauth_verifier=${codeVerifier}${cookieOptions}`);
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}

export function signState(state: string) {
  return hmac(state, getAppSecret());
}

export const OAUTH_REDIRECT = `${appUrl}/api/admin/drive/callback`;
