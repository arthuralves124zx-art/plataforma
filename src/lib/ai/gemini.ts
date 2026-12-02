import { env } from "@/lib/env";
import { studyMaterialSchema, type StudyMaterial } from "./schemas";

/**
 * Cliente mínimo do Google Gemini (generateContent) para gerar o material
 * de estudo a partir da transcrição. Chamada única ao final da aula.
 * Usa apenas `fetch` nativo. Sem fallback para modelos pagos.
 */

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_TIMEOUT_MS = 60_000;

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

export type GenerateStudyMaterialOptions = {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export function buildStudyMaterialPrompt(transcriptText: string): string {
  return [
    "Você é um professor assistente de ensino médio no Brasil.",
    "Sua única fonte de verdade é a TRANSCRIÇÃO da aula fornecida abaixo.",
    "Regras obrigatórias:",
    "1. Use exclusivamente o conteúdo da transcrição. Não invente fatos, fórmulas, exemplos ou nomes que não apareçam nela.",
    "2. Se alguma seção não tiver conteúdo na transcrição, devolva a lista vazia ([]) — nunca preencha com suposições.",
    "3. Escreva em português do Brasil, com linguagem clara e adequada ao ensino médio.",
    "4. Responda APENAS com um objeto JSON válido, sem texto fora do JSON e sem blocos de código.",
    "5. O JSON deve seguir exatamente este formato:",
    '{"summary":"resumo em 1 a 3 parágrafos",',
    '"concepts":[{"term":"conceito","definition":"definição curta"}],',
    '"formulas":[{"name":"nome","expression":"fórmula","when":"quando usar"}],',
    '"examPoints":["ponto que pode cair na prova"],',
    '"review":["revisão rápida em uma frase"],',
    '"flashcards":[{"front":"pergunta","back":"resposta"}]}',
    "",
    "TRANSCRIÇÃO:",
    '"""',
    transcriptText,
    '"""',
  ].join("\n");
}

function extractJson(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return (fenced ? fenced[1] : trimmed).trim();
}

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

/** Gera o material estruturado. Lança GeminiError em qualquer falha. */
export async function generateStudyMaterial(
  transcriptText: string,
  options: GenerateStudyMaterialOptions = {},
): Promise<StudyMaterial> {
  const apiKey = options.apiKey ?? env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiError("GEMINI_API_KEY não configurada.", "config", 0);
  }

  const text = transcriptText.trim();
  if (!text) {
    throw new GeminiError("Transcrição vazia.", "invalid", 400);
  }

  const model = options.model ?? env.GEMINI_MODEL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: buildStudyMaterialPrompt(text) }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = (error as { name?: string } | null)?.name ?? "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new GeminiError("A geração do resumo demorou demais.", "timeout", 408);
    }
    throw new GeminiError("Falha de rede ao falar com o Gemini.", "network", 0);
  }

  if (!response.ok) {
    let detail = "";
    try {
      detail = (await response.text()).slice(0, 500);
    } catch {
      detail = "";
    }
    throw new GeminiError(
      `Gemini respondeu ${response.status}${detail ? `: ${detail}` : ""}`,
      "http",
      response.status,
    );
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

  const data = payload as Record<string, unknown>;
  const feedback = data.promptFeedback as Record<string, unknown> | undefined;
  if (typeof feedback?.blockReason === "string") {
    throw new GeminiError("O conteúdo foi bloqueado pelo Gemini.", "blocked", 422);
  }

  const rawText = readTextParts(data);
  if (!rawText.trim()) {
    throw new GeminiError("O Gemini não devolveu conteúdo.", "invalid", 502);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJson(rawText));
  } catch {
    throw new GeminiError("O Gemini não devolveu JSON válido.", "invalid", 502);
  }

  const result = studyMaterialSchema.safeParse(parsed);
  if (!result.success) {
    throw new GeminiError("O Gemini devolveu um JSON fora do formato esperado.", "invalid", 502);
  }
  return result.data;
}
