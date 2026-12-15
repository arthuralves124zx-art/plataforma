import { PNG } from "pngjs";
import type { ExtractedAsset, ExtractedExam, ExtractedQuestion, PdfLine } from "./types";
import { parseAnswerKey } from "./gabarito";
import { linesFromTextItems, parseQuestionLines } from "./parse";
import { createOcrSession, type OcrSession } from "./ocr";
import { withTimeout } from "./timeout";

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
type Matrix = [number, number, number, number, number, number];
type PdfImage = { width: number; height: number; kind?: number; data?: Uint8Array | Uint8ClampedArray };
type PositionedImage = { data: Buffer; width: number; height: number; y: number };

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const MIN_IMAGE_SIDE = 60;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const RENDER_SCALE = 1.5;
const MIN_CROP_HEIGHT_PX = 20;
const MAX_BAND_HEIGHT_PDF = 500;

let canvasAvailable = false;

/** Tenta carregar o módulo `canvas` (node-canvas) para renderização vetorial
 *  de páginas PDF no Node.js. No S9/Termux o addon nativo não está
 *  disponível (não há gcc/make para compilar), então esta função retorna
 *  false e páginas vetoriais não são renderizadas — a questão fica marcada
 *  para revisão administrativa em vez de derrubar o servidor. */
function ensureCanvasAvailable(): boolean {
  if (canvasAvailable !== undefined) return canvasAvailable;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const canvasModuleName = "canvas";
    const canvasModule = require(canvasModuleName);
    const createCanvas = canvasModule.createCanvas;
    const CanvasImage = canvasModule.Image;
    (globalThis as { Image?: unknown; HTMLImageElement?: unknown }).Image = CanvasImage;
    (globalThis as { Image?: unknown; HTMLImageElement?: unknown }).HTMLImageElement = CanvasImage;
    canvasAvailable = true;
  } catch {
    canvasAvailable = false;
  }
  return canvasAvailable;
}

function multiply(left: Matrix, right: Matrix): Matrix {
  return [
    left[0] * right[0] + left[2] * right[1],
    left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3],
    left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4],
    left[1] * right[4] + left[3] * right[5] + left[5],
  ];
}

function imageToPng(image: PdfImage): Buffer | null {
  const width = Math.round(image.width);
  const height = Math.round(image.height);
  if (!width || !height || !image.data) return null;
  const png = new PNG({ width, height });
  const data = image.data;
  const kind = image.kind ?? (data.length === width * height * 4 ? 3 : data.length === width * height * 3 ? 2 : 1);

  if (kind === 3) {
    if (data.length < width * height * 4) return null;
    for (let index = 0; index < width * height; index += 1) {
      const source = index * 4;
      const target = index * 4;
      png.data[target] = data[source]!;
      png.data[target + 1] = data[source + 1]!;
      png.data[target + 2] = data[source + 2]!;
      png.data[target + 3] = data[source + 3]!;
    }
  } else if (kind === 2) {
    if (data.length < width * height * 3) return null;
    for (let index = 0; index < width * height; index += 1) {
      const source = index * 3;
      const target = index * 4;
      png.data[target] = data[source]!;
      png.data[target + 1] = data[source + 1]!;
      png.data[target + 2] = data[source + 2]!;
      png.data[target + 3] = 255;
    }
  } else {
    // GRAYSCALE_1BPP: um bit por pixel, empacotado por linha.
    const rowBytes = Math.ceil(width / 8);
    if (data.length < rowBytes * height) return null;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const bit = (data[y * rowBytes + (x >> 3)]! >> (7 - (x & 7))) & 1;
        const value = bit ? 255 : 0;
        const target = (y * width + x) * 4;
        png.data[target] = value;
        png.data[target + 1] = value;
        png.data[target + 2] = value;
        png.data[target + 3] = 255;
      }
    }
  }

  const buffer = PNG.sync.write(png);
  return buffer.length > MAX_IMAGE_BYTES ? null : buffer;
}

async function waitForObject(page: { objs: { get: (id: string, callback?: (value: unknown) => void) => unknown } }, name: string) {
  return new Promise<PdfImage | null>((resolve) => {
    let settled = false;
    const finish = (value: unknown) => {
      if (settled) return;
      settled = true;
      resolve((value as PdfImage) ?? null);
    };
    try {
      page.objs.get(name, finish);
    } catch {
      finish(null);
    }
    const timer = setTimeout(() => finish(null), 2500);
    if (typeof timer === "object") timer.unref?.();
  });
}

/** Extrai imagens incorporadas preservando o bitmap original (nunca descreve).
 *  Retorna também se há operações de pintura vetorial na página. */
async function extractPageImages(page: any, pdfjs: PdfJs): Promise<{
  images: PositionedImage[];
  hasVector: boolean;
}> {
  const images: PositionedImage[] = [];
  let operations: any;
  try {
    operations = await page.getOperatorList();
  } catch {
    return { images, hasVector: false };
  }

  let matrix: Matrix = [...IDENTITY] as Matrix;
  const stack: Matrix[] = [];
  let hasVector = false;

  for (let index = 0; index < operations.fnArray.length; index += 1) {
    const fn = operations.fnArray[index];
    const args = operations.argsArray[index] ?? [];

    if (fn === pdfjs.OPS.save) {
      stack.push([...matrix] as Matrix);
      continue;
    }
    if (fn === pdfjs.OPS.restore) {
      matrix = stack.pop() ?? ([...IDENTITY] as Matrix);
      continue;
    }
    if (fn === pdfjs.OPS.transform && args.length >= 6) {
      matrix = multiply(matrix, args.slice(0, 6) as Matrix);
      continue;
    }

    if (!hasVector && pageHasVectorGraphicsOp(fn)) hasVector = true;

    let image: PdfImage | null = null;
    if (fn === pdfjs.OPS.paintImageXObject && typeof args[0] === "string") {
      image = await waitForObject(page, args[0]);
    } else if (fn === pdfjs.OPS.paintInlineImageXObject && args[0]) {
      image = args[0] as PdfImage;
    }
    if (!image) continue;

    const width = Math.round(image.width);
    const height = Math.round(image.height);
    if (width < MIN_IMAGE_SIDE || height < MIN_IMAGE_SIDE) continue;
    const data = imageToPng(image);
    if (!data) continue;
    images.push({ data, width, height, y: matrix[5] });
  }

  return { images, hasVector };
}

function pageHasVectorGraphicsOp(fn: number): boolean {
  const VECTOR_OPS = new Set([
    /* path construction */ 13, 14, 15, 16, 17, 18, 19, /* rectangle */
    /* paint */ 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30,
    /* shading / form */ 62, 66, 91,
  ]);
  return VECTOR_OPS.has(fn);
}

/**
 * Renderiza uma página do PDF em canvas (via pdf.js + node-canvas) e recorta a
 * faixa vertical [yTopPdf, yBottomPdf] do enunciado. Somente páginas vetoriais
 * (sem imagem embutida) devem ser passadas aqui: páginas com imagem embutida
 * fazem o render do pdf.js lançar em Node, e essas imagens já são extraídas
 * pelo operador-lista acima.
 * pdf.js usa origem inferior-esquerda (y da base para cima); o canvas usa
 * origem superior-esquerda, então inverte o eixo Y ao recortar.
 */
async function renderPageRegion(
  page: any,
  pdfjs: PdfJs,
  yTopPdf: number,
  yBottomPdf: number,
): Promise<{ data: Buffer; width: number; height: number } | null> {
  if (!ensureCanvasAvailable()) return null;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const canvasModuleName = "canvas";
  const { createCanvas } = require(canvasModuleName);
  let canvas: any = null;
  try {
    const viewport = page.getViewport({ scale: RENDER_SCALE });
    canvas = createCanvas(viewport.width, viewport.height);
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx, viewport }).promise;

    const pageHeight = viewport.height / RENDER_SCALE;
    const cTop = Math.round(Math.max(0, pageHeight - yBottomPdf) * RENDER_SCALE);
    const cBottom = Math.round(Math.min(pageHeight, pageHeight - yTopPdf) * RENDER_SCALE);
    const cropW = Math.round(viewport.width);
    const cropH = Math.max(1, cBottom - cTop);
    if (cropH <= 0) return null;

    const crop = createCanvas(cropW, cropH);
    const cctx = crop.getContext("2d");
    cctx.drawImage(canvas, 0, cTop, cropW, cropH, 0, 0, cropW, cropH);
    const data = crop.toBuffer("image/png");
    return { data, width: cropW, height: cropH };
  } catch {
    return null;
  }
}

function classifyImageKind(pageLines: PdfLine[], y: number): ExtractedAsset["kind"] {
  const nearby = pageLines
    .filter((line) => Math.abs(line.y - y) < 220)
    .map((line) => line.text)
    .join(" ");
  if (/\b(gr[aá]fico|eixos?|legenda|escala)\b/i.test(nearby)) return "graph";
  if (/\b(tabela|colunas?|linhas?|dados)\b/i.test(nearby)) return "table";
  return "image";
}

function linesFromOcrText(text: string, page: number): PdfLine[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((line, index) => ({ text: line, page, y: -index, x: 0 }));
}

export type ExtractOptions = {
  gabaritoBuffer?: Buffer | null;
  /** Progresso por página para a fila mostrar onde está (PDFs digitalizados demoram). */
  onProgress?: (page: number, total: number) => void;
  /** Limite por página: uma página que trava não pode travar a importação inteira. */
  pageTimeoutMs?: number;
};

type PdfDocument = {
  numPages: number;
  getPage(pageNumber: number): Promise<any>;
  destroy(): Promise<void>;
};

let workerConfigured = false;

/**
 * No bundle do Next, o `pdfjs` tenta carregar `pdf.worker.mjs` como chunk
 * relativo e falha. Registramos o módulo do worker em `globalThis.pdfjsWorker`
 * — caminho oficialmente suportado pelo pdf.js para ambientes empacotados —
 * para que o fake worker use o handler já carregado e não faça import dinâmico.
 */
async function configurePdfWorker() {
  if (workerConfigured) return;
  workerConfigured = true;
  try {
    const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
  } catch {
    // Mantém o comportamento padrão; o erro de extração será sinalizado na fila.
  }
}

async function readDocument(pdfjs: PdfJs, buffer: Buffer): Promise<PdfDocument> {
  await configurePdfWorker();
  return pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
  }).promise as Promise<PdfDocument>;
}

async function readAnswerKeyBuffer(pdfjs: PdfJs, buffer: Buffer): Promise<Map<number, string>> {
  const doc = await readDocument(pdfjs, buffer);
  try {
    const chunks: string[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      chunks.push(content.items.map((item: { str?: string }) => item.str ?? "").join("\n"));
      page.cleanup();
    }
    return parseAnswerKey(chunks.join("\n"));
  } finally {
    await doc.destroy().catch(() => undefined);
  }
}

/**
 * Extrai questões, imagens, textos de apoio, fórmulas e gabarito de um PDF.
 * PDFs digitalizados passam por OCR apenas quando a página não tem texto.
 */
export async function extractExamPdf(buffer: Buffer, options: ExtractOptions = {}): Promise<ExtractedExam> {
  const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as PdfJs;
  const doc = await readDocument(pdfjs, buffer);
  const pageCount = doc.numPages;
  const pageTimeoutMs = options.pageTimeoutMs ?? Number(process.env.QUESTION_PDF_PAGE_TIMEOUT_MS ?? 45_000);
  const ocrTimeoutMs = Number(process.env.QUESTION_OCR_TIMEOUT_MS ?? 120_000);
  const lines: PdfLine[] = [];
  const imagesByPage = new Map<number, PositionedImage[]>();
  const ocrPages = new Set<number>();
  const vectorPages = new Set<number>();
  // Páginas vetoriais são mantidas abertas (sem cleanup) para evitar o
  // custo/erro de reobter a página depois do parse; liberadas no finally.
  const vectorPageByNumber = new Map<number, any>();
  let ocrSession: OcrSession | null | undefined;
  let usedOcr = false;
  let questions: ExtractedQuestion[] = [];
  let gabarito: Map<number, string>;

  try {
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      options.onProgress?.(pageNumber, pageCount);
      const page = await withTimeout(doc.getPage(pageNumber), pageTimeoutMs, `Leitura da página ${pageNumber}`);
      const content = (await withTimeout(page.getTextContent(), pageTimeoutMs, `Texto da página ${pageNumber}`)) as {
        items: Array<{ str?: string }>;
      };
      let pageLines = linesFromTextItems(content.items, pageNumber);
      let pageImages: PositionedImage[] = [];
      try {
        const result = await withTimeout(
          extractPageImages(page, pdfjs),
          pageTimeoutMs,
          `Imagens da página ${pageNumber}`,
        );
        pageImages = result.images;
        if (!pageImages.length && result.hasVector) {
          vectorPages.add(pageNumber);
          vectorPageByNumber.set(pageNumber, page);
        }
      } catch {
        pageImages = [];
      }
      imagesByPage.set(pageNumber, pageImages);

      const textLength = pageLines.reduce((total, line) => total + line.text.length, 0);
      if (textLength < 80 && pageImages.length) {
        if (ocrSession === undefined) {
          try {
            ocrSession = await withTimeout(createOcrSession(), ocrTimeoutMs, "Inicialização do OCR");
          } catch {
            // OCR indisponível/lento (ex.: traineddata ausente). Continua sem OCR:
            // a questão entra para revisão em vez de travar toda a importação.
            ocrSession = null;
          }
        }
        if (ocrSession) {
          const largest = pageImages
            .slice()
            .sort((left, right) => right.width * right.height - left.width * left.height)
            .slice(0, 2);
          const chunks: string[] = [];
          for (const image of largest) {
            try {
              const result = await withTimeout(ocrSession.recognize(image.data), ocrTimeoutMs, `OCR da página ${pageNumber}`);
              if (result?.text) chunks.push(result.text);
            } catch {
              // Página ilegível/travada: segue para as próximas em vez de abortar tudo.
            }
          }
          if (chunks.length) {
            ocrPages.add(pageNumber);
            usedOcr = true;
            pageLines = linesFromOcrText(chunks.join("\n"), pageNumber);
          }
        }
      }

      lines.push(...pageLines);
      if (!vectorPageByNumber.has(pageNumber)) {
        try {
          page.cleanup();
        } catch {
          // página já liberada; ignora.
        }
      }
    }
    const parsed = parseQuestionLines(lines);
    questions = parsed.questions;
    gabarito = parsed.gabarito;

    // Associa cada imagem à questão mais próxima na mesma página.
    for (const [pageNumber, images] of imagesByPage) {
      if (!images.length) continue;
      const candidates = questions.filter((question) => question.sourcePage === pageNumber);
      const fallback =
        candidates.length === 0
          ? questions.find((question) => (question.sourcePage ?? Number.MAX_SAFE_INTEGER) >= pageNumber) ??
            questions[questions.length - 1]
          : null;

      for (const image of images) {
        const pool = candidates.length ? candidates : fallback ? [fallback] : [];
        if (!pool.length) continue;
        let target = pool[0]!;
        let best = Number.POSITIVE_INFINITY;
        for (const question of pool) {
          const distance = Math.abs((question.sourceY ?? 0) - image.y);
          if (distance < best) {
            best = distance;
            target = question;
          }
        }
        const pageText = lines.filter((line) => line.page === pageNumber);
        target.assets.push({
          kind: classifyImageKind(pageText, image.y),
          data: image.data,
          mimeType: "image/png",
          page: pageNumber,
          position: target.assets.length,
          width: image.width,
          height: image.height,
        });
      }
    }

    // Páginas vetoriais sem imagem embutida: renderizar a página e recortar a
    // faixa de cada questão para preservar gráficos/diagramas desenhados por vetor.
    // No espaço de coordenadas do PDF o eixo Y sobe da base para o topo, então o
    // conteúdo abaixo do início da questão tem Y menor. A faixa vai de Y alta
    // (início da questão) até Y baixa (próxima questão ou limite da página).
    if (vectorPages.size) {
      for (const pageNumber of vectorPages) {
        const candidates = questions.filter((question) => question.sourcePage === pageNumber);
        if (!candidates.length) continue;
        const ordered = [...candidates].sort((a, b) => (a.sourceY ?? 0) - (b.sourceY ?? 0));
        const pageText = lines.filter((line) => line.page === pageNumber);
        for (let i = 0; i < ordered.length; i += 1) {
          const question = ordered[i]!;
          const yHigh = question.sourceY ?? 0;
          const yLow =
            i + 1 < ordered.length
              ? Math.min(yHigh - MIN_CROP_HEIGHT_PX, ordered[i + 1]!.sourceY ?? 0)
              : Math.max(0, yHigh - MAX_BAND_HEIGHT_PDF);
          if (yHigh - yLow < MIN_CROP_HEIGHT_PX) continue;

          const page = vectorPageByNumber.get(pageNumber);
          if (!page) {
            question.issues.push(`Não foi possível recuperar a página ${pageNumber} para extrair o elemento visual da questão.`);
            continue;
          }
          const rendered = await withTimeout(
            renderPageRegion(page, pdfjs, yLow, yHigh),
            pageTimeoutMs,
            `Render página ${pageNumber}`,
          );
          if (!rendered) {
            question.issues.push(`Falha ao extrair o elemento visual da página ${pageNumber}; revise a questão.`);
            continue;
          }
          question.assets.push({
            kind: classifyImageKind(pageText, yHigh),
            data: rendered.data,
            mimeType: "image/png",
            page: pageNumber,
            position: question.assets.length,
            width: rendered.width,
            height: rendered.height,
          });
        }
      }
    }

    // Libera as páginas vetoriais mantidas abertas para a renderização.
    for (const vp of vectorPageByNumber.values()) {
      try {
        vp.cleanup();
      } catch {
        // já liberada.
      }
    }
    vectorPageByNumber.clear();

  } finally {
    await doc.destroy().catch(() => undefined);
    await ocrSession?.close().catch(() => undefined);
  }

  if (ocrPages.size) {
    for (const question of questions) {
      if (question.sourcePage && ocrPages.has(question.sourcePage)) {
        question.ocrUsed = true;
        question.issues.push("Página digitalizada: texto obtido por OCR; revisar enunciado e alternativas");
      }
    }
  }

  // Quando não há texto e o OCR não produziu resultado, marca para revisão
  // (nunca inventa conteúdo). Isso evita "sucesso" vazio enganoso.
  if (!questions.length && !usedOcr) {
    const hasAnyImage = Array.from(imagesByPage.values()).some((v) => v.length > 0);
    const textLength = lines.reduce((total, line) => total + line.text.length, 0);
    if (hasAnyImage || textLength < 20) {
      questions.push({
        number: null,
        statement:
          "Não foi possível extrair o texto deste PDF automaticamente (arquivo digitalizado ou sem camada de texto). Revise e cadastre a questão manualmente, ou envie um PDF com texto selecionável.",
        alternatives: [],
        assets: [],
        issues: ["PDF sem texto selecionável; OCR indisponível ou sem resultado legível", "Revisão manual obrigatória"],
        ocrUsed: false,
      });
    }
  }

  if (options.gabaritoBuffer) {
    const separate = await readAnswerKeyBuffer(pdfjs, options.gabaritoBuffer);
    if (separate.size) gabarito = separate;
  }

  for (const question of questions) {
    const answer = question.number !== null ? gabarito.get(question.number) : undefined;
    question.correctOption = answer ?? null;
    const missing = "Gabarito não encontrado para esta questão";
    question.issues = question.issues.filter((issue) => issue !== missing);
    if (!answer) question.issues.push(missing);
  }

  return { questions, gabarito, pages: pageCount, usedOcr };
}
