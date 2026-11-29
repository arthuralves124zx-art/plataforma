import { NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "./logger";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function json(data: unknown, status = 200, headers?: HeadersInit) {
  // Registros do Prisma podem conter BigInt (tamanhos de arquivo). O
  // JSON.stringify nativo não os suporta, então normalizamos para number antes
  // de devolver a resposta.
  const sanitized = JSON.parse(JSON.stringify(data, (_key, value) => (typeof value === "bigint" ? Number(value) : value)) ?? "null");
  return NextResponse.json(sanitized, { status, headers });
}

export async function parseBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) {
    throw new ApiError(415, "Envie os dados como application/json.");
  }
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new ApiError(400, "JSON inválido.");
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new ApiError(400, "Dados inválidos.", result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  }
  return result.data;
}

export function handleApiError(error: unknown) {
  if (error instanceof ApiError) {
    return json({ error: error.message, ...(error.details ? { details: error.details } : {}) }, error.status);
  }
  logger.error("Erro não tratado na API", error);
  return json({ error: "Erro interno do servidor." }, 500);
}

export function bigintToNumber(value: bigint | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}
