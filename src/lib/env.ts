import { z } from "zod";

const raw = z.object({
  DATABASE_URL: z.string().min(1).default("file:./dev.db"),
  ENCRYPTION_KEY: z.string().optional(),
  APP_SECRET: z.string().optional(),
  APP_URL: z.string().url().default("http://localhost:3000"),
  TELEGRAM_API_ID: z.string().optional(),
  TELEGRAM_API_HASH: z.string().optional(),
  TELEGRAM_SESSION: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().optional(),
  GOOGLE_DRIVE_FOLDER_ID: z.string().optional(),
  STREAM_CACHE_MB: z.coerce.number().int().positive().default(512),
  MAX_UPLOAD_PARTS_MB: z.coerce.number().int().positive().default(8),
});

export const env = raw.parse({
  DATABASE_URL: process.env.DATABASE_URL,
  ENCRYPTION_KEY: process.env.ENCRYPTION_KEY,
  APP_SECRET: process.env.APP_SECRET,
  APP_URL: process.env.APP_URL,
  TELEGRAM_API_ID: process.env.TELEGRAM_API_ID,
  TELEGRAM_API_HASH: process.env.TELEGRAM_API_HASH,
  TELEGRAM_SESSION: process.env.TELEGRAM_SESSION,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  GOOGLE_REDIRECT_URI: process.env.GOOGLE_REDIRECT_URI,
  GOOGLE_DRIVE_FOLDER_ID: process.env.GOOGLE_DRIVE_FOLDER_ID,
  STREAM_CACHE_MB: process.env.STREAM_CACHE_MB,
  MAX_UPLOAD_PARTS_MB: process.env.MAX_UPLOAD_PARTS_MB,
});

export const isProd = process.env.NODE_ENV === "production";

function keyFromHex(value: string | undefined): Buffer | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    throw new Error("ENCRYPTION_KEY deve conter 64 caracteres hexadecimal (32 bytes).");
  }
  return Buffer.from(trimmed, "hex");
}

// Somente dev/test podem usar chaves temporárias conhecidas. Qualquer outro
// ambiente (produção, staging, preview ou NODE_ENV vazio) exige chaves próprias.
const relaxedSecrets = process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";

const devEphemeralKey = Buffer.from("lumina-dev-ephemeral-key-do-not-use-in-production!!");

let resolvedKey: Buffer | undefined;

/**
 * Valida a chave apenas quando ela é realmente usada (em runtime).
 * Assim o `next build` funciona sem segredos, mas nenhuma requisição real
 * consegue rodar em produção com a chave de desenvolvimento ou ausente.
 */
export function getEncryptionKey(): Buffer {
  if (resolvedKey) return resolvedKey;
  const key = keyFromHex(env.ENCRYPTION_KEY);
  if (!key && !relaxedSecrets) {
    throw new Error("ENCRYPTION_KEY é obrigatório (64 caracteres hexadecimal) fora de desenvolvimento/teste.");
  }
  if (key && !relaxedSecrets && key.every((byte) => byte === 0)) {
    throw new Error("ENCRYPTION_KEY não pode ser o valor de exemplo (zeros). Gere uma nova com: openssl rand -hex 32");
  }
  resolvedKey = key ?? devEphemeralKey;
  return resolvedKey;
}

let resolvedAppSecret: string | undefined;

export function getAppSecret(): string {
  if (resolvedAppSecret) return resolvedAppSecret;
  const value = env.APP_SECRET;
  if (!value) {
    if (relaxedSecrets) {
      resolvedAppSecret = "lumina-dev-secret-change-me";
      return resolvedAppSecret;
    }
    throw new Error("APP_SECRET é obrigatório fora de desenvolvimento/teste.");
  }
  if (!relaxedSecrets && /^0+$/.test(value.trim())) {
    throw new Error("APP_SECRET não pode ser o valor de exemplo (zeros). Gere uma nova com: openssl rand -hex 32");
  }
  resolvedAppSecret = value;
  return resolvedAppSecret;
}

export const appUrl = env.APP_URL.replace(/\/$/, "");
