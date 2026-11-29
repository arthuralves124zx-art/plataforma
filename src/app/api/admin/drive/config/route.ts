import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { handleApiError, json, parseBody } from "@/lib/http";
import { getGoogleSetting, getRedirectUri, saveGoogleSetting } from "@/lib/storage/drive";

const schema = z.object({
  clientId: z.string().trim().min(5).max(300),
  clientSecret: z.string().trim().min(5).max(300),
  redirectUri: z.string().url().optional(),
  folderId: z.string().trim().max(200).optional(),
});

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    return json({
      config: {
        clientIdConfigured: Boolean(await getGoogleSetting("client_id")),
        clientSecretConfigured: Boolean(await getGoogleSetting("client_secret")),
        redirectUri: await getRedirectUri(),
        folderId: await getGoogleSetting("folder_id"),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const input = await parseBody(request, schema);
    await saveGoogleSetting("client_id", input.clientId);
    await saveGoogleSetting("client_secret", input.clientSecret);
    if (input.redirectUri) await saveGoogleSetting("redirect_uri", input.redirectUri);
    if (input.folderId !== undefined) await saveGoogleSetting("folder_id", input.folderId);
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
