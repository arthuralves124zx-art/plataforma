import { createWorker } from "tesseract.js";

export type OcrResult = { text: string; confidence: number };

export type OcrSession = {
  recognize(buffer: Buffer): Promise<OcrResult | null>;
  close(): Promise<void>;
};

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
      worker = await createWorker(language, 1, { logger: () => undefined });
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
