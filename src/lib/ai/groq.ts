import { z } from "zod";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import {
  normalizeAiPayload,
  parseJsonFromText,
  promptFingerprint,
  type AiNormalizeKind,
} from "./normalize-json";

/**
 * Cliente mínimo da Groq: transcrição de áudio (Whisper) e geração de JSON
 * (chat completions). Usa apenas `fetch` nativo — nenhuma dependência nova.
 * Server-only: nunca importar em componentes client.
 */

const GROQ_TRANSCRIPTION_ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions";
const GROQ_CHAT_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 30_000;

export type TranscriptSegment = {
  startSec: number;
  endSec: number;
  text: string;
};

export type TranscribeResult = {
  text: string;
  segments: TranscriptSegment[];
  language?: string;
  durationSec?: number;
};

export type GroqErrorKind = "config" | "http" | "timeout" | "network" | "invalid";

export class GroqError extends Error {
  constructor(
    message: string,
    public readonly kind: GroqErrorKind,
    public readonly status: number,
    public readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "GroqError";
  }
}

export type TranscribeChunkOptions = {
  audioBuffer: Buffer | Uint8Array;
  mimeType: string;
  language?: string;
  model?: string;
  apiKey?: string;
  fileName?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

function extensionForMime(mimeType: string): string {
  if (mimeType.includes("wav")) return "wav";
  if (mimeType.includes("mp4") || mimeType.includes("m4a")) return "m4a";
  if (mimeType.includes("mpeg") || mimeType.includes("mp3")) return "mp3";
  if (mimeType.includes("ogg")) return "ogg";
  return "webm";
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizeSegments(raw: unknown): TranscriptSegment[] {
  if (!Array.isArray(raw)) return [];
  const segments: TranscriptSegment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const text = typeof record.text === "string" ? record.text.trim() : "";
    if (!text) continue;
    const start = asNumber(record.start) ?? 0;
    const end = asNumber(record.end) ?? start;
    segments.push({ startSec: start, endSec: end, text });
  }
  return segments;
}

/** Transcreve um chunk de áudio. Lança GroqError em qualquer falha. */
export async function transcribeChunk(options: TranscribeChunkOptions): Promise<TranscribeResult> {
  const apiKey = options.apiKey ?? env.GROQ_API_KEY;
  if (!apiKey) {
    throw new GroqError("GROQ_API_KEY não configurada.", "config", 0);
  }

  const model = options.model ?? env.GROQ_MODEL;
  const language = options.language ?? "pt";
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  const form = new FormData();
  const bytes = new Uint8Array(options.audioBuffer);
  const fileName = options.fileName ?? `chunk.${extensionForMime(options.mimeType)}`;
  form.set("file", new Blob([bytes], { type: options.mimeType }), fileName);
  form.set("model", model);
  form.set("language", language);
  form.set("response_format", "verbose_json");
  form.set("temperature", "0");

  let response: Response;
  try {
    response = await fetchImpl(GROQ_TRANSCRIPTION_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = (error as { name?: string } | null)?.name ?? "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new GroqError("A transcrição demorou demais.", "timeout", 408);
    }
    throw new GroqError("Falha de rede ao falar com a Groq.", "network", 0);
  }

  if (!response.ok) {
    let detail = "";
    try {
      detail = (await response.text()).slice(0, 500);
    } catch {
      detail = "";
    }
    const retryAfter = Number(response.headers.get("retry-after"));
    throw new GroqError(
      `Groq respondeu ${response.status}${detail ? `: ${detail}` : ""}`,
      "http",
      response.status,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new GroqError("Resposta inválida da Groq.", "invalid", 502);
  }

  if (!payload || typeof payload !== "object") {
    throw new GroqError("Resposta vazia da Groq.", "invalid", 502);
  }

  const data = payload as Record<string, unknown>;
  const segments = normalizeSegments(data.segments);
  const directText = typeof data.text === "string" ? data.text.trim() : "";
  const text = directText || segments.map((segment) => segment.text).join(" ").trim();

  if (!text) {
    throw new GroqError("A Groq não devolveu texto.", "invalid", 502);
  }

  return {
    text,
    segments,
    language: typeof data.language === "string" ? data.language : undefined,
    durationSec: asNumber(data.duration),
  };
}

export type GenerateGroqJsonOptions<T> = {
  prompt: string;
  schema: z.ZodType<T>;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
  temperature?: number;
  /**
   * Normalização opcional aplicada antes do Zod. `none` mantém a validação
   * estrita; usado só nas respostas com formato conhecido (questões/passo a passo).
   */
  normalize?: AiNormalizeKind;
  fetchImpl?: typeof fetch;
  label?: string;
};

function readChatContent(payload: Record<string, unknown>): string {
  const choices = payload.choices;
  if (!Array.isArray(choices) || choices.length === 0) return "";
  const first = choices[0] as Record<string, unknown> | undefined;
  const message = first?.message as Record<string, unknown> | undefined;
  const content = message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (!part || typeof part !== "object") return "";
        const text = (part as Record<string, unknown>).text;
        return typeof text === "string" ? text : "";
      })
      .join("");
  }
  return "";
}

function readGroqErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const error = (payload as Record<string, unknown>).error;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === "string") return message;
  }
  return fallback;
}

/**
 * Gera e valida um JSON estruturado via Groq. Lança GroqError em qualquer
 * falha — nunca devolve conteúdo parcial. Usado como fallback de rate limit.
 */
export async function generateGroqJson<T>(options: GenerateGroqJsonOptions<T>): Promise<T> {
  // A geração de questões tem chave própria para não consumir a cota da
  // transcrição; se ausente, reaproveita a chave histórica.
  const apiKey = options.apiKey ?? env.GROQ_QUESTION_API_KEY ?? env.GROQ_API_KEY;
  if (!apiKey) {
    throw new GroqError("GROQ_API_KEY não configurada.", "config", 0);
  }
  const prompt = options.prompt.trim();
  if (!prompt) {
    throw new GroqError("Prompt vazio.", "invalid", 400);
  }

  const model = options.model ?? env.GROQ_QUESTION_MODEL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputTokens = options.maxOutputTokens ?? 8_192;
  const temperature = options.temperature ?? 0.5;
  const fetchImpl = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchImpl(GROQ_CHAT_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "system",
            content: "Você é um gerador de questões. Responda somente com JSON válido, sem markdown e sem comentários.",
          },
          { role: "user", content: prompt },
        ],
        temperature,
        max_completion_tokens: maxOutputTokens,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = (error as { name?: string } | null)?.name ?? "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new GroqError("A geração de questões demorou demais.", "timeout", 408);
    }
    throw new GroqError("Falha de rede ao falar com a Groq.", "network", 0);
  }

  if (!response.ok) {
    let payload: unknown = null;
    let raw = "";
    try {
      raw = await response.text();
      payload = raw ? JSON.parse(raw) : null;
    } catch {
      payload = null;
    }
    const retryAfter = Number(response.headers.get("retry-after"));
    const message = readGroqErrorMessage(payload, raw.slice(0, 300) || `Groq respondeu ${response.status}`);
    throw new GroqError(
      `Groq respondeu ${response.status}: ${message}`,
      "http",
      response.status,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new GroqError("Resposta inválida da Groq.", "invalid", 502);
  }
  if (!payload || typeof payload !== "object") {
    throw new GroqError("Resposta vazia da Groq.", "invalid", 502);
  }

  const data = payload as Record<string, unknown>;
  const rawText = readChatContent(data);
  if (!rawText.trim()) {
    throw new GroqError("A Groq não devolveu conteúdo.", "invalid", 502);
  }

  let parsed: unknown;
  try {
    parsed = parseJsonFromText(rawText);
  } catch {
    logger.warn("Groq devolveu texto sem JSON válido", {
      label: options.label,
      model,
      promptHash: promptFingerprint(prompt),
      preview: rawText.slice(0, 240),
    });
    throw new GroqError("A Groq não devolveu JSON válido.", "invalid", 502);
  }

  const normalized = normalizeAiPayload(parsed, options.normalize);
  const result = options.schema.safeParse(normalized);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join(" | ");
    logger.warn("Groq devolveu JSON fora do formato", {
      label: options.label,
      provider: "groq",
      model,
      promptHash: promptFingerprint(prompt),
      issues,
    });
    throw new GroqError(`A IA devolveu um JSON fora do formato esperado (${issues}).`, "invalid", 502);
  }

  const usage = data.usage as Record<string, unknown> | undefined;
  logger.info("Groq gerou JSON", {
    label: options.label ?? "question-generation",
    model,
    promptTokens: usage?.prompt_tokens,
    outputTokens: usage?.completion_tokens,
  });

  return result.data;
}
