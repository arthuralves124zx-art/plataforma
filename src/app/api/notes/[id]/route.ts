import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireUser, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { noteUpdateSchema } from "@/lib/validation";

type Ctx = { params: Promise<{ id: string }> };

async function ownNote(id: string, userId: string) {
  const note = await prisma.lessonNote.findFirst({ where: { id, userId } });
  if (!note) throw new ApiError(404, "Anotação não encontrada.");
  return note;
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const { id } = await params;
    const current = await ownNote(id, user.id);
    const input = await parseBody(request, noteUpdateSchema);

    const content = input.content ?? current.content;
    const drawing = input.drawing !== undefined ? input.drawing : current.drawing;
    if (!content.trim() && !drawing) throw new ApiError(400, "Escreva algo ou desenhe antes de salvar.");

    const note = await prisma.lessonNote.update({
      where: { id },
      data: {
        content,
        drawing: drawing ?? null,
        positionSec: input.positionSec !== undefined ? input.positionSec : current.positionSec,
      },
    });
    return json({ note });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const { id } = await params;
    await ownNote(id, user.id);
    await prisma.lessonNote.delete({ where: { id } });
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
