import { createHash } from "node:crypto";
import type { QuestionAlternative } from "./types";

/** Normalização usada só para deduplicação — nunca para exibir a questão. */
export function normalizeForHash(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Hash determinístico de enunciado + alternativas.
 * A mesma questão importada de novo cai no mesmo hash e é marcada como duplicata.
 */
export function questionSourceHash(statement: string, alternatives: QuestionAlternative[]): string {
  const payload = [
    normalizeForHash(statement),
    ...alternatives
      .slice()
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((alternative) => `${alternative.key}:${normalizeForHash(alternative.text)}`),
  ].join("|");
  return createHash("sha256").update(payload).digest("hex");
}

export function fileSourceHash(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}
