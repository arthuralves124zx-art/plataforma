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
 * Cliente mínimo do Google Gemini (generateContent) usando `fetch` nativo.
 * Recebe um prompt e um schema Zod; devolve o JSON já validado.
 * Sem dependências novas e sem fallback para modelos pagos.
 */

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_OUTPUT_TOKENS = 16_384;
const MIN_MAX_OUTPUT_TOKENS = 8_192;
/** Erros de capacidade/cota do Gemini são passageiros; vale insistir. */
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 5;
const MAX_REPAIR_ATTEMPTS = 1;

function retryDelayMs(attempt: number, retryAfterSec?: number): number {
  if (retryAfterSec && retryAfterSec > 0) return Math.min(retryAfterSec * 1000, 6_000);
  const base = 700 * 2 ** (attempt - 1);
  return Math.min(base + Math.floor(Math.random() * 400), 6_000);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type GeminiErrorKind = "config" | "http" | "timeout" | "network" | "invalid" | "blocked";

export class GeminiError extends Error {
  constructor(
    message: string,
    public readonly kind: GeminiErrorKind,
    public readonly status: number,
    public readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "GeminiError";
  }
}

export type GenerateJsonOptions<T> = {
  prompt: string;
  schema: z.ZodType<T>;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
  temperature?: number;
  /**
   * JSON Schema compatível com o subconjunto OpenAPI do Gemini. Quando
   * informado, a API é instruída a produzir exatamente essa estrutura.
   */
  jsonSchema?: Record<string, unknown>;
  /** Alias aceito para responseSchema (subset OpenAPI do Gemini). */
  responseSchema?: Record<string, unknown>;
  /**
   * Normalização opcional aplicada antes do Zod. `none` mantém a validação
   * estrita; usado só nas respostas com formato conhecido (questões/passo a passo).
   */
  normalize?: AiNormalizeKind;
  fetchImpl?: typeof fetch;
  label?: string;
};

function readTextParts(payload: Record<string, unknown>): string {
  const candidates = payload.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return "";
  const first = candidates[0] as Record<string, unknown> | undefined;
  if (!first) return "";
  const content = first.content as Record<string, unknown> | undefined;
  const parts = content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((part) => {
      if (!part || typeof part !== "object") return "";
      const text = (part as Record<string, unknown>).text;
      return typeof text === "string" ? text : "";
    })
    .join("");
}

function readFinishReason(payload: Record<string, unknown>): string | undefined {
  const candidates = payload.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return undefined;
  const first = candidates[0] as Record<string, unknown> | undefined;
  return typeof first?.finishReason === "string" ? first.finishReason : undefined;
}

function redactGeminiText(value: string): string {
  // Defesa em profundidade: remove chaves/URLs com query sensível se aparecerem.
  return value
    .replace(/key=[^&\s"']+/gi, "key=[REDACTED]")
    .replace(/AIza[0-9A-Za-z_\-]{10,}/g, "[REDACTED_KEY]");
}

function strictJsonPrompt(prompt: string): string {
  return [
    prompt.trim(),
    "",
    "FORMATO DE SAÍDA (obrigatório):",
    "- Responda com UM ÚNICO objeto JSON válido.",
    "- Sem markdown, sem cercas ```, sem comentários e sem texto antes/depois.",
    "- Inclua todos os campos exigidos pelo formato solicitado.",
    "- Use português do Brasil, nível ensino médio.",
    "- Use somente o conteúdo da transcrição/contexto fornecido; não invente informações.",
  ].join("\n");
}

function repairPrompt(originalPrompt: string, badOutput: string, issue: string): string {
  return [
    "Corrija a resposta abaixo para JSON válido.",
    "Responda SOMENTE com um único objeto JSON válido, sem markdown/comentários/texto extra.",
    "Mantenha todos os campos necessários e preserve o conteúdo fiel; não invente fatos.",
    "",
    "Problema detectado: " + issue.slice(0, 300),
    "",
    "INSTRUÇÃO ORIGINAL (resumo de formato):",
    originalPrompt.slice(0, 4000),
    "",
    "RESPOSTA ANTERIOR (corrigir):",
    badOutput.slice(0, 6000),
  ].join("\n");
}

/**
 * Gera e valida um JSON estruturado. Lança GeminiError em qualquer falha —
 * nunca devolve conteúdo parcial ou inventado.
 */
export async function generateGeminiJson<T>(options: GenerateJsonOptions<T>): Promise<T> {
  const apiKey = options.apiKey ?? env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiError("GEMINI_API_KEY não configurada.", "config", 0);
  }
  const prompt = options.prompt.trim();
  if (!prompt) {
    throw new GeminiError("Prompt vazio.", "invalid", 400);
  }

  const model = options.model ?? env.GEMINI_MODEL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxOutputTokens = Math.max(MIN_MAX_OUTPUT_TOKENS, options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS);
  const temperature = options.temperature ?? 0.2;
  const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const responseSchema = options.responseSchema ?? options.jsonSchema;
  const strictPrompt = strictJsonPrompt(prompt);

  const buildBody = (promptText: string) =>
    JSON.stringify({
      contents: [{ role: "user", parts: [{ text: promptText }] }],
      generationConfig: {
        temperature,
        responseMimeType: "application/json",
        ...(responseSchema ? { responseSchema } : {}),
        maxOutputTokens,
      },
    });

  async function callGemini(promptText: string): Promise<Record<string, unknown>> {
    let response: Response | null = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: buildBody(promptText),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const name = (error as { name?: string } | null)?.name ?? "";
        if (name === "TimeoutError" || name === "AbortError") {
          throw new GeminiError("A geração do material demorou demais.", "timeout", 408);
        }
        if (attempt === MAX_ATTEMPTS) {
          throw new GeminiError("Falha de rede ao falar com o Gemini.", "network", 0);
        }
        logger.warn("Falha de rede ao falar com o Gemini; tentando novamente", {
          attempt,
          label: options.label,
          model,
        });
        await sleep(retryDelayMs(attempt));
        continue;
      }

      if (response.ok) break;

      let detail = "";
      try {
        detail = (await response.text()).slice(0, 500);
      } catch {
        detail = "";
      }
      const retryAfterHeader = Number(response.headers.get("retry-after"));
      const retryAfterSec = Number.isFinite(retryAfterHeader) && retryAfterHeader > 0 ? retryAfterHeader : undefined;
      const failure = new GeminiError(
        redactGeminiText(`Gemini respondeu ${response.status}${detail ? `: ${detail}` : ""}`),
        "http",
        response.status,
        retryAfterSec,
      );
      if (!RETRYABLE_STATUS.has(response.status) || attempt === MAX_ATTEMPTS) throw failure;

      logger.warn("Gemini indisponível; tentando novamente", {
        attempt,
        status: response.status,
        label: options.label,
        model,
        retryAfterSec,
      });
      response = null;
      await sleep(retryDelayMs(attempt, retryAfterSec));
    }

    if (!response) {
      throw new GeminiError("Falha de rede ao falar com o Gemini.", "network", 0);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new GeminiError("Resposta inválida do Gemini.", "invalid", 502);
    }
    if (!payload || typeof payload !== "object") {
      throw new GeminiError("Resposta vazia do Gemini.", "invalid", 502);
    }
    return payload as Record<string, unknown>;
  }

  function parseAndValidate(data: Record<string, unknown>, promptText: string): T {
    const feedback = data.promptFeedback as Record<string, unknown> | undefined;
    if (typeof feedback?.blockReason === "string") {
      throw new GeminiError("O conteúdo foi bloqueado pelo Gemini.", "blocked", 422);
    }

    const rawText = readTextParts(data);
    if (!rawText.trim()) {
      throw new GeminiError("O Gemini não devolveu conteúdo (invalid_json).", "invalid", 502);
    }

    let parsed: unknown;
    try {
      parsed = parseJsonFromText(rawText);
    } catch {
      const finishReason = readFinishReason(data);
      logger.warn("Gemini devolveu texto sem JSON válido", {
        label: options.label,
        model,
        promptHash: promptFingerprint(promptText),
        finishReason,
        preview: redactGeminiText(rawText).slice(0, 240),
      });
      if (finishReason === "MAX_TOKENS") {
        throw new GeminiError("A resposta do Gemini foi truncada pelo limite de tokens (invalid_json).", "invalid", 502);
      }
      throw new GeminiError("O Gemini não devolveu JSON válido (invalid_json).", "invalid", 502);
    }

    const normalized = normalizeAiPayload(parsed, options.normalize);
    const result = options.schema.safeParse(normalized);
    if (!result.success) {
      const issues = result.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join(" | ");
      logger.warn("Gemini devolveu JSON fora do formato", {
        label: options.label,
        provider: "gemini",
        model,
        promptHash: promptFingerprint(promptText),
        issues,
      });
      throw new GeminiError(`O Gemini devolveu um JSON fora do formato esperado (${issues}).`, "invalid", 502);
    }
    return result.data;
  }

  let lastInvalid: GeminiError | null = null;
  let promptText = strictPrompt;
  for (let attempt = 0; attempt <= MAX_REPAIR_ATTEMPTS; attempt += 1) {
    const data = await callGemini(promptText);
    try {
      const result = parseAndValidate(data, promptText);
      const usage = data.usageMetadata as Record<string, unknown> | undefined;
      logger.info("Gemini gerou JSON", {
        label: options.label ?? "material",
        model,
        promptTokens: usage?.promptTokenCount,
        outputTokens: usage?.candidatesTokenCount,
        repaired: attempt > 0,
      });
      return result;
    } catch (error) {
      const geminiError = error instanceof GeminiError ? error : null;
      const rawText = redactGeminiText(readTextParts(data));
      const isTruncated = geminiError?.message.includes("truncada pelo limite de tokens");
      const repairable =
        geminiError?.kind === "invalid" &&
        !isTruncated &&
        attempt < MAX_REPAIR_ATTEMPTS;
      if (!repairable) throw error;
      lastInvalid = geminiError;
      promptText = repairPrompt(prompt, rawText, geminiError.message);
      logger.warn("Gemini JSON inválido; tentando 1 reparo", {
        label: options.label,
        model,
        attempt: attempt + 1,
      });
    }
  }

  throw lastInvalid ?? new GeminiError("O Gemini não devolveu JSON válido (invalid_json).", "invalid", 502);
}
