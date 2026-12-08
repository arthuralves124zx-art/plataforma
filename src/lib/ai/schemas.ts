import { z } from "zod";

/**
 * Schemas do assistente de estudos (piloto IA).
 * Ficam isolados em src/lib/ai para não alterar validações existentes.
 */

const lessonId = z.string().trim().min(1, "lessonId é obrigatório.").max(200);
const sessionId = z.string().trim().min(1, "sessionId é obrigatório.").max(200);

export const lessonIdSchema = lessonId;

export const transcriptQuerySchema = z.object({ lessonId });

export const startTranscriptSchema = z.object({
  lessonId,
  language: z.string().trim().min(2).max(20).default("pt-BR"),
  /** Apaga transcrição/apostila atuais e recomeça a captura do zero. */
  restart: z.boolean().optional().default(false),
});

const base64Pattern = /^[A-Za-z0-9+/]+={0,2}$/;

export const chunkSchema = z
  .object({
    lessonId,
    sessionId,
    seq: z.coerce.number().int().min(0).max(100_000),
    startSec: z.coerce.number().min(0).max(86_400),
    endSec: z.coerce.number().min(0).max(86_400),
    audioBase64: z
      .string()
      .min(1, "Áudio vazio.")
      // Limite textual folgado; o limite real (MB) é checado em bytes.
      .max(16_000_000, "Áudio grande demais.")
      .regex(base64Pattern, "audioBase64 inválido."),
    mimeType: z
      .string()
      .trim()
      .max(100)
      .regex(/^(audio\/[\w.+-]+|video\/webm|application\/octet-stream)$/i, "mimeType inválido."),
  })
  .refine((data) => data.endSec > data.startSec, {
    message: "endSec deve ser maior que startSec.",
    path: ["endSec"],
  });

export const finishTranscriptSchema = z.object({ lessonId, sessionId });

/** Regeneração/atualização do material a partir de uma transcrição já salva. */
export const materialRequestSchema = z.object({
  lessonId,
  force: z.boolean().optional().default(false),
});

/** Converte um audioBase64 em bytes, rejeitando payloads acima do limite. */
export function decodeAudioBase64(value: string, maxBytes: number): Buffer {
  const buffer = Buffer.from(value, "base64");
  if (buffer.length === 0) throw new Error("Áudio vazio.");
  if (buffer.length > maxBytes) throw new Error("Áudio grande demais.");
  return buffer;
}
