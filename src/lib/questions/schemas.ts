import { z } from "zod";
import { ensureMathDelimiters } from "@/lib/math/latex";
import type { QuestionAlternative } from "./types";

export const alternativeSchema = z.object({
  key: z.string().trim().toUpperCase().regex(/^[A-E]$/, "Alternativa deve ser A, B, C, D ou E."),
  text: z.string().trim().min(1, "Alternativa vazia.").max(5000),
});

export const questionUpdateSchema = z.object({
  statement: z.string().trim().min(1).max(20_000).optional(),
  alternatives: z.array(alternativeSchema).min(2).max(5).optional(),
  correctOption: z.string().trim().toUpperCase().regex(/^[A-E]$/).nullable().optional(),
  subjectId: z.string().min(1).nullable().optional(),
  topicId: z.string().min(1).nullable().optional(),
  institutionId: z.string().min(1).nullable().optional(),
  examId: z.string().min(1).nullable().optional(),
  year: z.coerce.number().int().min(1998).max(2100).nullable().optional(),
  originalNumber: z.coerce.number().int().min(1).max(300).nullable().optional(),
  difficulty: z.enum(["facil", "medio", "dificil"]).optional(),
  status: z.enum(["draft", "review", "approved", "rejected"]).optional(),
  resolution: z.string().trim().max(20_000).nullable().optional(),
  explanation: z.string().trim().max(20_000).nullable().optional(),
  needsReview: z.boolean().optional(),
  reviewReason: z.string().trim().max(1000).nullable().optional(),
});

export const batchApproveSchema = z.object({
  questionIds: z.array(z.string().min(1)).min(1, "Informe ao menos uma questão.").max(200),
});

export const answerSchema = z.object({
  selectedOption: z.string().trim().toUpperCase().regex(/^[A-E]$/, "Escolha uma alternativa de A a E."),
});

export const explanationSchema = z.object({
  mode: z.enum(["normal", "simplificada"]).default("normal"),
});

export function parseAlternatives(value: string): QuestionAlternative[] {
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.key === "string" && typeof item.text === "string")
      .map((item) => ({
        key: String(item.key).toUpperCase(),
        text: ensureMathDelimiters(String(item.text)),
      }));
  } catch {
    return [];
  }
}

export function normalizeAlternatives(alternatives: QuestionAlternative[]): QuestionAlternative[] {
  const map = new Map<string, string>();
  for (const alternative of alternatives) map.set(alternative.key.toUpperCase(), alternative.text.trim());
  return Array.from(map.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, text]) => ({ key, text }));
}

/** Formato estável para o painel administrativo e para o aluno. */
export function serializeQuestion(question: {
  alternatives: string;
  assets?: Array<{ id: string; kind: string; mimeType: string | null; content: string | null; caption: string | null; position: number; width: number | null; height: number | null; page: number | null }>;
  [key: string]: unknown;
}) {
  return {
    ...question,
    alternatives: parseAlternatives(question.alternatives),
    assets: question.assets?.slice().sort((left, right) => left.position - right.position),
  };
}
