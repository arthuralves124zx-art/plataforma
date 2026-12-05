import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveInside } from "../storage/local";

/**
 * Armazenamento dos PDFs de prova e das imagens extraídas.
 * Usa a mesma proteção contra path traversal do storage de aulas.
 */
export const QUESTION_ROOT = path.resolve(process.cwd(), process.env.QUESTION_STORAGE_DIR ?? "storage/questions");

export function questionPath(key: string): string {
  return resolveInside(QUESTION_ROOT, key);
}

export async function saveQuestionFile(key: string, data: Buffer): Promise<void> {
  const target = questionPath(key);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, data);
}

export async function readQuestionFile(key: string): Promise<Buffer> {
  return readFile(questionPath(key));
}

export async function questionFileSize(key: string): Promise<number> {
  return (await stat(questionPath(key))).size;
}

export async function deleteQuestionFile(key: string): Promise<void> {
  await rm(questionPath(key), { force: true });
}

export function safeOriginalName(fileName: string): string {
  const base = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
  return base || "arquivo.pdf";
}
