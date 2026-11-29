import type { Lesson, ModuleFile } from "@prisma/client";
import { ApiError } from "../http";
import { streamDriveRange } from "./drive";
import { resolveInside, streamLocalFile, VIDEO_ROOT, type RangeResult } from "./local";

export * from "./local";

/** Único ponto de entrega de bytes ao player. Nunca expõe IDs do Drive ao navegador. */
export async function streamLesson(lesson: Lesson, rangeHeader: string | null): Promise<RangeResult> {
  if (lesson.storageBackend === "local") {
    if (!lesson.storageKey) throw new ApiError(404, "Aula sem arquivo associado.");
    const filePath = resolveInside(VIDEO_ROOT, lesson.storageKey);
    return streamLocalFile(filePath, rangeHeader, lesson.mimeType ?? undefined);
  }
  if (!lesson.driveFileId) {
    throw new ApiError(409, "Esta aula ainda não possui vídeo importado.");
  }
  return streamDriveRange(
    lesson.driveFileId,
    rangeHeader,
    lesson.sizeBytes ? Number(lesson.sizeBytes) : null,
    lesson.mimeType ?? "video/mp4",
  );
}

/** Entrega dos PDFs de apoio; Range não é usado pelo navegador, mas é suportado. */
export async function streamModuleFile(file: ModuleFile, rangeHeader: string | null): Promise<RangeResult> {
  if (file.storageBackend === "local") {
    if (!file.storageKey) throw new ApiError(404, "PDF sem arquivo associado.");
    const filePath = resolveInside(VIDEO_ROOT, file.storageKey);
    return streamLocalFile(filePath, rangeHeader, file.mimeType ?? "application/pdf");
  }
  if (!file.driveFileId) throw new ApiError(409, "Este PDF ainda não foi importado.");
  return streamDriveRange(
    file.driveFileId,
    rangeHeader,
    file.sizeBytes ? Number(file.sizeBytes) : null,
    file.mimeType ?? "application/pdf",
  );
}
