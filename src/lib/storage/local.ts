import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { ApiError } from "../http";

export const VIDEO_ROOT = path.resolve(process.cwd(), process.env.STORAGE_DIR ?? "storage/videos");
export const CACHE_ROOT = path.resolve(process.cwd(), process.env.CACHE_DIR ?? "storage/cache");

/** Impede path traversal: mesmo uma chave vinda do banco e sanitizada. */
export function resolveInside(root: string, key: string): string {
  const normalized = path.normalize(key).replace(/^(\.\.[/\\])+/, "");
  const target = path.resolve(root, normalized);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new ApiError(400, "Caminho de arquivo inválido.");
  }
  return target;
}

export type ByteRange = { start: number; end: number };

export function parseRangeHeader(header: string | null, total: number): ByteRange | null | "invalid" {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return "invalid";
  let start: number;
  let end: number;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (suffix <= 0) return "invalid";
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : total - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) return "invalid";
  return { start, end: Math.min(end, total - 1) };
}

export type RangeResult = {
  status: 200 | 206;
  total: number;
  start: number;
  end: number;
  body: ReadableStream<Uint8Array>;
  contentType: string;
  etag?: string;
};

export function contentTypeFor(name: string): string {
  const ext = path.extname(name).toLowerCase();
  const map: Record<string, string> = {
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".mov": "video/quicktime",
    ".m4v": "video/x-m4v",
    ".ogv": "video/ogg",
  };
  return map[ext] ?? "application/octet-stream";
}

export async function streamLocalFile(filePath: string, rangeHeader: string | null, contentType?: string): Promise<RangeResult> {
  let size: number;
  try {
    size = (await stat(filePath)).size;
  } catch {
    throw new ApiError(404, "Arquivo de vídeo não encontrado no armazenamento.");
  }

  const parsed = parseRangeHeader(rangeHeader, size);
  if (parsed === "invalid") {
    throw new ApiError(416, "Intervalo inválido.", { contentRange: `bytes */${size}` });
  }
  const start = parsed?.start ?? 0;
  const end = parsed?.end ?? Math.max(0, size - 1);
  const status = parsed ? 206 : 200;
  const nodeStream = createReadStream(filePath, { start, end });
  return {
    status,
    total: size,
    start,
    end,
    body: Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>,
    contentType: contentType ?? contentTypeFor(filePath),
  };
}
