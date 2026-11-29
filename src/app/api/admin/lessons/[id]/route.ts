import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { deleteDriveFile } from "@/lib/storage/drive";
import { resolveInside, VIDEO_ROOT } from "@/lib/storage/local";
import { rm } from "node:fs/promises";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  description: z.string().trim().max(1000).optional(),
  position: z.number().int().min(0).optional(),
  durationSec: z.number().int().min(0).nullable().optional(),
  importStatus: z.enum(["ready", "pending", "importing", "failed"]).optional(),
});

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const { id } = await params;
    const input = await parseBody(request, patchSchema);
    const lesson = await prisma.lesson.update({ where: { id }, data: input });
    return json({ lesson: { ...lesson, sizeBytes: lesson.sizeBytes ? Number(lesson.sizeBytes) : null } });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const { id } = await params;
    const deleteFile = new URL(request.url).searchParams.get("deleteFile") === "true";
    const lesson = await prisma.lesson.findUnique({ where: { id } });
    if (!lesson) throw new ApiError(404, "Aula não encontrada.");
    if (deleteFile) {
      // Operação explicitamente solicitada pelo administrador via parâmetro.
      if (lesson.driveFileId) await deleteDriveFile(lesson.driveFileId).catch(() => undefined);
      if (lesson.storageBackend === "local" && lesson.storageKey) {
        await rm(resolveInside(VIDEO_ROOT, lesson.storageKey), { force: true });
      }
    }
    await prisma.lesson.delete({ where: { id } });
    return json({ ok: true, fileDeleted: deleteFile });
  } catch (error) {
    return handleApiError(error);
  }
}
