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
  // Assistente de estudos (piloto IA). Tudo opcional para não quebrar o build
  // sem chaves; a feature fica desligada por padrão.
  AI_ASSISTANT_ENABLED: z.string().default("false"),
  GROQ_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default("whisper-large-v3"),
  GEMINI_MODEL: z.string().default("gemini-3.5-flash-lite"),
  AI_MAX_CONCURRENT_TRANSCRIPTS: z.coerce.number().int().positive().default(1),
  AI_CHUNK_SEC: z.coerce.number().int().positive().default(30),
  AI_MAX_CHUNK_MB: z.coerce.number().positive().default(2),
  AI_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(30),
  AI_RATE_LIMIT_PER_DAY: z.coerce.number().int().positive().default(500),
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
  AI_ASSISTANT_ENABLED: process.env.AI_ASSISTANT_ENABLED,
  GROQ_API_KEY: process.env.GROQ_API_KEY,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GROQ_MODEL: process.env.GROQ_MODEL,
  GEMINI_MODEL: process.env.GEMINI_MODEL,
  AI_MAX_CONCURRENT_TRANSCRIPTS: process.env.AI_MAX_CONCURRENT_TRANSCRIPTS,
  AI_CHUNK_SEC: process.env.AI_CHUNK_SEC,
  AI_MAX_CHUNK_MB: process.env.AI_MAX_CHUNK_MB,
  AI_RATE_LIMIT_PER_MIN: process.env.AI_RATE_LIMIT_PER_MIN,
  AI_RATE_LIMIT_PER_DAY: process.env.AI_RATE_LIMIT_PER_DAY,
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

/** Feature flag do assistente de estudos. Desligada por padrão. */
export function aiAssistantEnabled(): boolean {
  return /^(1|true|yes|on)$/i.test(env.AI_ASSISTANT_ENABLED.trim());
}
