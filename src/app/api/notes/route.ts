import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireUser, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { listUserNotes } from "@/lib/notes";
import { noteSchema } from "@/lib/validation";

/** Lista as anotações do aluno em uma aula — ou todas, quando lessonId não é informado. */
export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const lessonId = request.nextUrl.searchParams.get("lessonId") ?? undefined;
    const notes = await listUserNotes(user.id, lessonId);
    return json({ notes });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Cria uma anotação (texto e/ou desenho) na aula informada. */
export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const input = await parseBody(request, noteSchema);

    const lesson = await prisma.lesson.findUnique({ where: { id: input.lessonId }, select: { id: true } });
    if (!lesson) throw new ApiError(404, "Aula não encontrada.");

    const note = await prisma.lessonNote.create({
      data: {
        userId: user.id,
        lessonId: lesson.id,
        content: input.content,
        drawing: input.drawing ?? null,
        positionSec: input.positionSec ?? null,
      },
    });
    return json({ note }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
