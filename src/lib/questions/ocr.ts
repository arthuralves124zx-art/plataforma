import { createWorker } from "tesseract.js";
import path from "node:path";
import fs from "node:fs";

export type OcrResult = { text: string; confidence: number };

export type OcrSession = {
  recognize(buffer: Buffer): Promise<OcrResult | null>;
  close(): Promise<void>;
};

function localLangPath(language: string): string | undefined {
  // Usa traineddata local quando disponível (evita download lento/instável).
  const candidates = [
    path.resolve(process.cwd(), `${language}.traineddata`),
    path.resolve(process.cwd(), "tessdata", `${language}.traineddata`),
  ];
  return candidates.find((p) => fs.existsSync(p)) ? path.dirname(candidates.find((p) => fs.existsSync(p))!) : undefined;
}

/**
 * OCR usado apenas em páginas sem texto (PDF digitalizado).
 * Falha de traineddata/rede não derruba a importação: devolve null e a questão
 * é marcada para revisão administrativa.
 */
export async function createOcrSession(): Promise<OcrSession | null> {
  if (process.env.LUMINA_QUESTION_OCR_DISABLED === "1") return null;

  for (const language of ["por", "eng"]) {
    let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
    try {
      const langPath = localLangPath(language);
      worker = await createWorker(language, 1, {
        logger: () => undefined,
        ...(langPath ? { langPath, cachePath: langPath, gzip: false } : {}),
      } as never);
      let closed = false;
      return {
        async recognize(buffer: Buffer) {
          try {
            const { data } = await worker!.recognize(buffer);
            const text = String(data.text ?? "").trim();
            if (!text) return null;
            return { text, confidence: Number(data.confidence ?? 0) };
          } catch {
            return null;
          }
        },
        async close() {
          if (closed) return;
          closed = true;
          await worker!.terminate().catch(() => undefined);
        },
      };
    } catch {
      await worker?.terminate().catch(() => undefined);
    }
  }

  return null;
}
