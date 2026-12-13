import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform, pipeline } from "node:stream";
import { promisify } from "node:util";
import { google } from "googleapis";
import type { drive_v3 } from "googleapis";
import { prisma } from "../db";
import { decrypt, encrypt } from "../crypto";
import { appUrl, env } from "../env";
import { ApiError } from "../http";
import { logger } from "../logger";
import { CACHE_ROOT, parseRangeHeader, resolveInside, streamLocalFile, type ByteRange, type RangeResult } from "./local";
import { DRIVE_RECONNECT_MESSAGE, DRIVE_RECONNECT_REASON, isDriveAuthError } from "./drive-errors";

const pipe = promisify(pipeline);

async function getToken(key: string): Promise<string | null> {
  const row = await prisma.credential.findUnique({ where: { provider_key: { provider: "google", key } } });
  if (!row) return null;
  try {
    return decrypt(row.value);
  } catch {
    return null;
  }
}

export async function saveTokens(tokens: Record<string, unknown>) {
  // Merge com o registro atual: uma reconexão que não devolva refresh_token
  // não pode apagar o refresh_token antigo (perderia o acesso por completo).
  const current = await getToken("tokens");
  const merged = { ...(current ? (JSON.parse(current) as Record<string, unknown>) : {}), ...tokens };
  const encrypted = encrypt(JSON.stringify(merged));
  await prisma.credential.upsert({
    where: { provider_key: { provider: "google", key: "tokens" } },
    create: { provider: "google", key: "tokens", value: encrypted },
    update: { value: encrypted },
  });
}

/** Configurações OAuth podem vir do .env ou ser salvas (cifradas) pelo painel admin. */
export async function getGoogleSetting(key: string): Promise<string | null> {
  const stored = await getToken(key);
  if (stored) return stored;
  const map: Record<string, string | undefined> = {
    client_id: process.env.GOOGLE_CLIENT_ID || env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET || env.GOOGLE_CLIENT_SECRET,
    redirect_uri: process.env.GOOGLE_REDIRECT_URI || env.GOOGLE_REDIRECT_URI,
    folder_id: process.env.GOOGLE_DRIVE_FOLDER_ID || env.GOOGLE_DRIVE_FOLDER_ID,
  };
  return map[key] ?? null;
}

export async function saveGoogleSetting(key: string, value: string) {
  await prisma.credential.upsert({
    where: { provider_key: { provider: "google", key } },
    create: { provider: "google", key, value: encrypt(value) },
    update: { value: encrypt(value) },
  });
}

/** Cliente desktop do Google usa loopback na raiz; em produção usamos a rota explícita. */
export async function getRedirectUri(): Promise<string> {
  const configured = await getGoogleSetting("redirect_uri");
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") return `${appUrl}/api/admin/drive/callback`;
  return new URL(appUrl).origin;
}

export async function makeOAuthClient() {
  const clientId = await getGoogleSetting("client_id");
  const clientSecret = await getGoogleSetting("client_secret");
  const redirectUri = await getRedirectUri();
  if (!clientId || !clientSecret) {
    throw new ApiError(400, "Google Drive não configurado. Informe Client ID e Client Secret no painel administrativo.");
  }
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

export async function getDriveClient(): Promise<drive_v3.Drive> {
  const auth = await makeOAuthClient();
  const raw = await getToken("tokens");
  if (!raw) throw new ApiError(409, "Google Drive não conectado. Conecte sua conta no painel.");
  const tokens = JSON.parse(raw) as Record<string, unknown>;
  auth.setCredentials(tokens as never);
  auth.on("tokens", async (refreshed) => {
    try {
      const current = await getToken("tokens");
      const merged = { ...(current ? JSON.parse(current) : {}), ...refreshed };
      await prisma.credential.upsert({
        where: { provider_key: { provider: "google", key: "tokens" } },
        create: { provider: "google", key: "tokens", value: encrypt(JSON.stringify(merged)) },
        update: { value: encrypt(JSON.stringify(merged)) },
      });
    } catch (error) {
      logger.error("Falha ao persistir token OAuth atualizado", error);
    }
  });
  return google.drive({ version: "v3", auth });
}

export async function driveStatus() {
  try {
    const drive = await getDriveClient();
    const [about, folder] = await Promise.all([
      drive.about.get({ fields: "storageQuota,user(emailAddress,displayName)" }),
      (async () => {
        const id = await getGoogleSetting("folder_id");
        if (!id) return null;
        return drive.files.get({ fileId: id, fields: "id,name" });
      })(),
    ]);
    return {
      connected: true,
      user: about.data.user,
      quota: about.data.storageQuota,
      folder: folder?.data ?? null,
    };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (isDriveAuthError(error)) {
      throw new ApiError(409, DRIVE_RECONNECT_MESSAGE, { reason: DRIVE_RECONNECT_REASON });
    }
    throw new ApiError(409, "Não foi possível verificar a conexão com o Google Drive.", {
      reason: error instanceof Error ? error.message.slice(0, 200) : "erro desconhecido",
    });
  }
}

function escapeDriveQuery(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/** Cria (ou reaproveita) uma pasta no Drive, opcionalmente dentro de outra pasta. */
export async function driveEnsureFolder(name: string, parentId?: string | null): Promise<string> {
  const drive = await getDriveClient();
  const safeName = name.replace(/[\\/]/g, " - ").trim().slice(0, 120) || "Sem nome";
  const parent = parentId === undefined ? await getGoogleSetting("folder_id") : parentId;
  const parentFilter = parent ? ` and '${escapeDriveQuery(parent)}' in parents` : "";
  const q = `mimeType='application/vnd.google-apps.folder' and name='${escapeDriveQuery(safeName)}' and trashed=false${parentFilter}`;
  const existing = await drive.files.list({ q, fields: "files(id,name)", pageSize: 1, spaces: "drive" });
  const found = existing.data.files?.[0]?.id;
  if (found) return found;
  const created = await drive.files.create({
    requestBody: {
      name: safeName,
      mimeType: "application/vnd.google-apps.folder",
      ...(parent ? { parents: [parent] } : {}),
    },
    fields: "id,name",
  });
  if (!created.data.id) throw new Error("O Google Drive não retornou o ID da pasta criada.");
  return created.data.id;
}

export async function driveUpload(filePath: string, fileName: string, mimeType: string, targetFolderId?: string | null) {
  const drive = await getDriveClient();
  const folderId = targetFolderId === undefined ? await getGoogleSetting("folder_id") : targetFolderId;
  const fileSize = (await stat(filePath)).size;
  const response = await drive.files.create(
    {
      uploadType: "resumable",
      requestBody: {
        name: fileName,
        ...(folderId ? { parents: [folderId] } : {}),
        mimeType,
        appProperties: { origin: "lumina", importedAt: new Date().toISOString() },
      },
      media: { mimeType, body: createReadStream(filePath) },
      fields: "id,name,size,mimeType",
    },
    {
      headers: { "X-Upload-Content-Length": String(fileSize) },
      timeout: Number(process.env.DRIVE_UPLOAD_TIMEOUT_MS ?? 600_000),
    },
  );
  if (!response.data.id) throw new Error("Google Drive não retornou o ID do arquivo.");
  return {
    id: response.data.id,
    name: response.data.name,
    size: response.data.size ? Number(response.data.size) : fileSize,
  };
}

export async function driveFileInfo(fileId: string) {
  const drive = await getDriveClient();
  const response = await drive.files.get({ fileId, fields: "id,name,size,mimeType,trashed" });
  return response.data;
}

async function cachePathFor(fileId: string) {
  return resolveInside(CACHE_ROOT, `${fileId.replace(/[^a-zA-Z0-9_-]/g, "_")}.cache`);
}

/** Remove os arquivos mais antigos até o cache caber no limite configurado. */
async function pruneCache(maxBytes: number) {
  const names = await readdir(CACHE_ROOT).catch(() => [] as string[]);
  const files = (await Promise.all(names.map(async (name) => {
    const fullPath = resolveInside(CACHE_ROOT, name);
    const info = await stat(fullPath).catch(() => null);
    return info ? { fullPath, size: info.size, mtime: info.mtimeMs } : null;
  }))).filter((file): file is { fullPath: string; size: number; mtime: number } => Boolean(file));

  let total = files.reduce((sum, file) => sum + file.size, 0);
  if (total <= maxBytes) return;
  files.sort((a, b) => a.mtime - b.mtime);
  for (const file of files) {
    if (total <= maxBytes) break;
    await unlink(file.fullPath).catch(() => undefined);
    total -= file.size;
  }
}

/** Faz o download completo uma única vez quando o Drive não honra Range (modo de compatibilidade). */
async function ensureCached(fileId: string, source: Readable, maxBytes: number): Promise<string> {
  await mkdir(CACHE_ROOT, { recursive: true });
  await pruneCache(maxBytes);
  const target = await cachePathFor(fileId);
  const temp = `${target}.${Date.now()}.part`;
  let written = 0;
  const guarded = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      written += chunk.length;
      if (written > maxBytes) {
        callback(new ApiError(413, "Arquivo maior que o limite do cache de streaming."));
        return;
      }
      callback(null, chunk);
    },
  });
  try {
    await pipe(source.pipe(guarded), createWriteStream(temp));
    await rename(temp, target);
    return target;
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

/**
 * Streaming via endpoint próprio. Tenta Range direto no Drive; se a resposta vier
 * 200 (sem suporte parcial), faz cache local único e passa a servir o arquivo
 * a partir dele. O cache é controlado por STREAM_CACHE_MB.
 */
export async function streamDriveRange(
  fileId: string,
  rangeHeader: string | null,
  expectedSize: number | null,
  contentType: string,
): Promise<RangeResult> {
  const drive = await getDriveClient();
  const parsed = expectedSize && expectedSize > 0 ? parseRangeHeader(rangeHeader, expectedSize) : null;
  if (parsed === "invalid") {
    throw new ApiError(416, "Intervalo inválido.", { contentRange: `bytes */${expectedSize ?? 0}` });
  }
  const requested: ByteRange | null = parsed;

  const headers: Record<string, string> = {};
  if (requested) headers.Range = `bytes=${requested.start}-${requested.end}`;

  const response = (await drive.files
    .get({ fileId, alt: "media" }, { responseType: "stream", headers })
    .catch((error: unknown) => {
      if (isDriveAuthError(error)) {
        throw new ApiError(409, DRIVE_RECONNECT_MESSAGE, { reason: DRIVE_RECONNECT_REASON });
      }
      throw error;
    })) as unknown as { status?: number; data: Readable; headers?: Record<string, string> };

  if (requested && response.status === 206) {
    const nodeStream = response.data;
    nodeStream.on("error", (error) => logger.error("Erro no stream do Drive", error));
    return {
      status: 206,
      total: expectedSize ?? requested.end + 1,
      start: requested.start,
      end: requested.end,
      body: Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>,
      contentType: response.headers?.["content-type"] ?? contentType,
      etag: response.headers?.etag,
    };
  }

  if (requested) {
    logger.warn("Drive não respondeu 206 para Range; ativando cache local de compatibilidade", { fileId });
    const cached = await ensureCached(fileId, response.data, env.STREAM_CACHE_MB * 1024 * 1024);
    return streamLocalFile(cached, rangeHeader, contentType);
  }

  return {
    status: 200,
    total: expectedSize ?? 0,
    start: 0,
    end: Math.max(0, (expectedSize ?? 1) - 1),
    body: Readable.toWeb(response.data) as ReadableStream<Uint8Array>,
    contentType: response.headers?.["content-type"] ?? contentType,
    etag: response.headers?.etag,
  };
}

export async function findDriveVideos(limit = 50) {
  const drive = await getDriveClient();
  const response = await drive.files.list({
    pageSize: Math.min(limit, 200),
    fields: "nextPageToken,files(id,name,size,mimeType,createdTime,trashed)",
    q: "trashed = false and mimeType contains 'video/'",
    orderBy: "createdTime desc",
  });
  return response.data.files ?? [];
}

export async function deleteDriveFile(fileId: string) {
  const drive = await getDriveClient();
  await drive.files.delete({ fileId });
}
