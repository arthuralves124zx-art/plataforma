import { env } from "@/lib/env";

/**
 * Cliente mínimo da Groq para transcrição de áudio (Whisper).
 * Usa apenas `fetch` nativo — nenhuma dependência nova.
 * Server-only: nunca importar em componentes client.
 */

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions";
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
    response = await fetchImpl(GROQ_ENDPOINT, {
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
