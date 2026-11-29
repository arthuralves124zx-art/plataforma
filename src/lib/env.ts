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

function requireSecret(name: string, value: string | undefined): string {
  if (value) return value;
  if (relaxedSecrets) return name === "APP_SECRET" ? "lumina-dev-secret-change-me" : "";
  throw new Error(`${name} é obrigatório fora de desenvolvimento/teste.`);
}

const explicitKey = keyFromHex(env.ENCRYPTION_KEY);
if (!explicitKey && !relaxedSecrets) {
  throw new Error("ENCRYPTION_KEY é obrigatório (64 caracteres hexadecimal) fora de desenvolvimento/teste.");
}
if (explicitKey && !relaxedSecrets && explicitKey.every((byte) => byte === 0)) {
  throw new Error("ENCRYPTION_KEY não pode ser o valor de exemplo (zeros). Gere uma nova com: openssl rand -hex 32");
}
if (env.APP_SECRET && !relaxedSecrets && /^0+$/.test(env.APP_SECRET.trim())) {
  throw new Error("APP_SECRET não pode ser o valor de exemplo (zeros). Gere uma nova com: openssl rand -hex 32");
}

const devEphemeralKey = Buffer.from("lumina-dev-ephemeral-key-do-not-use-in-production!!");

export const encryptionKey: Buffer = explicitKey ?? devEphemeralKey;
export const appSecret: string = requireSecret("APP_SECRET", env.APP_SECRET);

export const appUrl = env.APP_URL.replace(/\/$/, "");
