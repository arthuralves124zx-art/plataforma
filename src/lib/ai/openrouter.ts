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
 * Cliente mínimo da OpenRouter (API compatível com OpenAI Chat Completions).
 * Usado para as matérias roteadas ao DeepSeek. Sem SDK novo: apenas fetch nativo.
 */

export type OpenRouterErrorKind = "config" | "http" | "timeout" | "network" | "invalid";

export class OpenRouterError extends Error {
  constructor(
    message: string,
    public readonly kind: OpenRouterErrorKind,
    public readonly status: number,
    public readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "OpenRouterError";
  }
}

export type GenerateOpenRouterJsonOptions<T> = {
  prompt: string;
  schema: z.ZodType<T>;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
  temperature?: number;
  /**
   * Envia `response_format: json_object`. Modelos `:free` da OpenRouter em
   * geral não anunciam suporte a structured outputs; nesses casos omitimos o
   * campo e confiamos no prompt + extração do JSON.
   */
  jsonMode?: boolean;
  /**
   * Normalização opcional aplicada antes do Zod. `none` mantém a validação
   * estrita; usado só nas respostas com formato conhecido (questões/passo a passo).
   */
  normalize?: AiNormalizeKind;
  fetchImpl?: typeof fetch;
  label?: string;
};

function readContent(payload: Record<string, unknown>): string {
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

function readErrorMessage(payload: unknown, fallback: string): string {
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
 * Gera e valida um JSON estruturado. Lança OpenRouterError em qualquer falha —
 * nunca devolve conteúdo parcial.
 */
export async function generateOpenRouterJson<T>(options: GenerateOpenRouterJsonOptions<T>): Promise<T> {
  const apiKey = options.apiKey ?? env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new OpenRouterError("OPENROUTER_API_KEY não configurada.", "config", 0);
  }
  const prompt = options.prompt.trim();
  if (!prompt) {
    throw new OpenRouterError("Prompt vazio.", "invalid", 400);
  }

  const baseUrl = (options.baseUrl ?? env.OPENROUTER_BASE_URL).replace(/\/$/, "");
  const model = options.model ?? env.OPENROUTER_MATH_MODEL;
  const timeoutMs = options.timeoutMs ?? env.QUESTION_AI_TIMEOUT_MS;
  const maxOutputTokens = options.maxOutputTokens ?? 24_000;
  const temperature = options.temperature ?? 0.45;
  const jsonMode = options.jsonMode ?? !model.endsWith(":free");
  const fetchImpl = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": env.APP_URL,
        "X-Title": "Luminn",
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
        max_tokens: maxOutputTokens,
        ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = (error as { name?: string } | null)?.name ?? "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new OpenRouterError("A geração de questões demorou demais.", "timeout", 408);
    }
    throw new OpenRouterError("Falha de rede ao falar com a OpenRouter.", "network", 0);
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
    const message = readErrorMessage(payload, raw.slice(0, 300) || `OpenRouter respondeu ${response.status}`);
    throw new OpenRouterError(
      `OpenRouter respondeu ${response.status}: ${message}`,
      "http",
      response.status,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new OpenRouterError("Resposta inválida da OpenRouter.", "invalid", 502);
  }
  if (!payload || typeof payload !== "object") {
    throw new OpenRouterError("Resposta vazia da OpenRouter.", "invalid", 502);
  }

  const data = payload as Record<string, unknown>;
  const rawText = readContent(data);
  if (!rawText.trim()) {
    throw new OpenRouterError("A OpenRouter não devolveu conteúdo.", "invalid", 502);
  }

  let parsed: unknown;
  try {
    parsed = parseJsonFromText(rawText);
  } catch {
    logger.warn("OpenRouter devolveu texto sem JSON válido", {
      label: options.label,
      model,
      promptHash: promptFingerprint(prompt),
      preview: rawText.slice(0, 240),
    });
    throw new OpenRouterError("A OpenRouter não devolveu JSON válido.", "invalid", 502);
  }

  const normalized = normalizeAiPayload(parsed, options.normalize);
  const result = options.schema.safeParse(normalized);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join(" | ");
    logger.warn("OpenRouter devolveu JSON fora do formato", {
      label: options.label,
      provider: "openrouter",
      model,
      promptHash: promptFingerprint(prompt),
      issues,
    });
    throw new OpenRouterError(`A IA devolveu um JSON fora do formato esperado (${issues}).`, "invalid", 502);
  }

  const usage = data.usage as Record<string, unknown> | undefined;
  logger.info("OpenRouter gerou JSON", {
    label: options.label ?? "question-generation",
    model,
    promptTokens: usage?.prompt_tokens,
    outputTokens: usage?.completion_tokens,
  });

  return result.data;
}
