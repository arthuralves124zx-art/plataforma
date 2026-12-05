import { createHash } from "node:crypto";

/**
 * Normalização de respostas JSON de provedores de IA.
 *
 * Objetivo: aceitar apenas diferenças simples de formatação (markdown, texto
 * ao redor, aliases de campo, alternativas em objeto) e continuar rejeitando
 * respostas incompletas. Nunca inventa alternativas, gabarito ou explicação.
 *
 * Server-only.
 */

export type AiNormalizeKind = "questions" | "reasoning" | "none";

/** Identifica a requisição nos logs sem expor o prompt nem chaves. */
export function promptFingerprint(prompt: string): string {
  return createHash("sha256").update(prompt).digest("hex").slice(0, 12);
}

const QUESTION_KEYS = ["A", "B", "C", "D", "E"] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function pickString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = asString(record[key]);
    if (value) return value;
  }
  return null;
}

function normalizeTextForMatch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function letterFrom(value: unknown): string | null {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5) {
    return QUESTION_KEYS[value - 1] ?? null;
  }
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  const direct = normalized.match(/\b([A-E])\b/);
  if (direct) return direct[1] ?? null;
  const compact = normalized.replace(/[^A-E]/g, "");
  if (compact.length === 1) return compact;
  return null;
}

function normalizeDifficulty(value: unknown): "facil" | "medio" | "dificil" | null {
  const text = asString(value);
  if (!text) return null;
  const normalized = normalizeTextForMatch(text);
  if (["facil", "easy", "basico", "basic", "simples"].includes(normalized)) return "facil";
  if (["medio", "medium", "intermediario", "moderado"].includes(normalized)) return "medio";
  if (["dificil", "hard", "avancado", "avancada", "complexo"].includes(normalized)) return "dificil";
  return null;
}

function normalizeAlternativeItem(item: unknown, index: number): { key: string; text: string } | null {
  if (typeof item === "string") {
    const text = item.trim();
    return text ? { key: QUESTION_KEYS[index] ?? "", text } : null;
  }
  const record = asRecord(item);
  if (!record) return null;

  const text =
    pickString(record, ["text", "texto", "value", "content", "description", "resposta", "answer", "body"]) ??
    asString(record.label);
  if (!text) return null;

  const key =
    letterFrom(record.key) ??
    letterFrom(record.letter) ??
    letterFrom(record.option) ??
    letterFrom(record.letra) ??
    letterFrom(record.id) ??
    QUESTION_KEYS[index] ??
    "";

  return { key, text };
}

function normalizeAlternatives(value: unknown): Array<{ key: string; text: string }> | undefined {
  if (value == null) return undefined;

  if (Array.isArray(value)) {
    const alternatives = value
      .map((item, index) => normalizeAlternativeItem(item, index))
      .filter((item): item is { key: string; text: string } => Boolean(item));
    return alternatives.length ? alternatives : undefined;
  }

  const record = asRecord(value);
  if (!record) return undefined;

  const entries = Object.entries(record);
  const alternatives = entries
    .map(([key, item], index) => {
      const text =
        typeof item === "string"
          ? item.trim()
          : pickString(asRecord(item) ?? {}, ["text", "texto", "value", "content", "description", "label"]);
      if (!text) return null;
      return { key: letterFrom(key) ?? QUESTION_KEYS[index] ?? "", text };
    })
    .filter((item): item is { key: string; text: string } => Boolean(item));

  return alternatives.length ? alternatives : undefined;
}

function normalizeCorrectOption(
  value: unknown,
  alternatives: Array<{ key: string; text: string }> | undefined,
): string | undefined {
  const letter = letterFrom(value);
  if (letter) return letter;

  const text = asString(value);
  if (!text || !alternatives) return undefined;
  const normalized = normalizeTextForMatch(text);
  const match = alternatives.find((alternative) => normalizeTextForMatch(alternative.text) === normalized);
  return match?.key;
}

function normalizeQuestion(value: unknown): Record<string, unknown> {
  const record = asRecord(value);
  if (!record) return {};

  const statement = pickString(record, [
    "statement",
    "enunciado",
    "question",
    "pergunta",
    "text",
    "prompt",
    "body",
  ]);
  const alternatives = normalizeAlternatives(
    record.alternatives ??
      record.options ??
      record.choices ??
      record.alternativas ??
      record.opcoes ??
      record.opções ??
      record.items ??
      record.respostas,
  );
  const correctOption = normalizeCorrectOption(
    record.correctOption ??
      record.correct ??
      record.answer ??
      record.correct_answer ??
      record.correctAlternative ??
      record.correctKey ??
      record.gabarito,
    alternatives,
  );
  const explanation = pickString(record, [
    "explanation",
    "justification",
    "justificativa",
    "explicacao",
    "explicação",
    "why",
    "rationale",
  ]);
  const resolution = pickString(record, [
    "resolution",
    "reasoning",
    "solution",
    "resolucao",
    "resolução",
    "stepByStep",
    "passoAPasso",
  ]);
  const topic = pickString(record, ["topic", "topicName", "assunto"]);
  const subtopic = pickString(record, ["subtopic", "subtopicName", "subassunto"]);
  const difficulty = normalizeDifficulty(record.difficulty ?? record.level ?? record.nivel ?? record.dificuldade);

  return {
    ...(statement ? { statement } : {}),
    ...(alternatives ? { alternatives } : {}),
    ...(correctOption ? { correctOption } : {}),
    ...(explanation ? { explanation } : {}),
    ...(resolution ? { resolution } : {}),
    ...(topic ? { topic } : {}),
    ...(subtopic ? { subtopic } : {}),
    ...(difficulty ? { difficulty } : {}),
  };
}

function extractQuestionArray(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  const record = asRecord(value);
  if (!record) return null;

  const direct =
    record.questions ??
    record.question ??
    record.items ??
    record.data ??
    record.result ??
    record.questoes ??
    record.questões;
  if (Array.isArray(direct)) return direct;
  if (asRecord(direct)) return [direct];

  // Objeto único de questão.
  if (record.statement || record.enunciado || record.alternatives || record.options) return [record];
  return null;
}

export function normalizeAiPayload(value: unknown, kind: AiNormalizeKind = "none"): unknown {
  if (kind === "none") return value;

  if (kind === "reasoning") {
    if (typeof value === "string") {
      const text = value.trim();
      return text ? { reasoning: text } : value;
    }
    const record = asRecord(value);
    if (!record) return value;
    const reasoning = pickString(record, [
      "reasoning",
      "resolution",
      "solution",
      "explanation",
      "justification",
      "resolucao",
      "resolução",
      "passoAPasso",
      "text",
    ]);
    return reasoning ? { reasoning } : value;
  }

  const questions = extractQuestionArray(value);
  if (!questions) return value;
  return { questions: questions.map(normalizeQuestion) };
}

/** Remove cercas Markdown, inclusive quando há texto antes/depois. */
function stripCodeFences(text: string): string {
  const fenced = /```(?:json|javascript|js)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced?.[1]) return fenced[1].trim();
  return text.trim();
}

/**
 * Remove vírgulas finais fora de strings. É uma correção conservadora: não
 * altera o conteúdo de textos.
 */
function removeTrailingCommas(text: string): string {
  let output = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }
    if (char === ",") {
      let lookahead = index + 1;
      while (lookahead < text.length && /\s/.test(text[lookahead]!)) lookahead += 1;
      const next = text[lookahead];
      if (next === "}" || next === "]") continue;
    }
    output += char;
  }
  return output;
}

/** Extrai o primeiro valor JSON completo, respeitando strings e aninhamento. */
function extractFirstJsonValue(text: string): string | null {
  const start = text.search(/[\[{]/);
  if (start < 0) return null;

  const stack: string[] = [];
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{" || char === "[") {
      stack.push(char);
      continue;
    }
    if (char === "}" || char === "]") {
      const open = stack.pop();
      if ((char === "}" && open !== "{") || (char === "]" && open !== "[")) return null;
      if (!stack.length) return text.slice(start, index + 1);
    }
  }
  return null;
}

/** Converte o texto bruto da IA em JSON, com correções simples de formatação. */
export function parseJsonFromText(text: string): unknown {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!trimmed) throw new SyntaxError("Resposta vazia.");

  try {
    return JSON.parse(trimmed);
  } catch {
    // continua
  }

  const withoutFences = stripCodeFences(trimmed);
  try {
    return JSON.parse(withoutFences);
  } catch {
    // continua
  }

  const extracted = extractFirstJsonValue(withoutFences) ?? extractFirstJsonValue(trimmed);
  if (!extracted) throw new SyntaxError("Nenhum objeto JSON encontrado na resposta.");

  const cleaned = removeTrailingCommas(extracted);
  return JSON.parse(cleaned);
}

/** Prévia segura para logs: nunca inclui chaves de API. */
export function previewForLog(value: unknown, max = 800): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (!text) return "";
  return text.replace(/\s+/g, " ").slice(0, max);
}
