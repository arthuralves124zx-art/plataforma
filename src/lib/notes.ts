import { prisma } from "./db";

/** Notas do aluno, opcionalmente filtradas por aula, com aula/módulo/matéria para exibição. */
export async function listUserNotes(userId: string, lessonId?: string) {
  return prisma.lessonNote.findMany({
    where: { userId, ...(lessonId ? { lessonId } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: {
      lesson: {
        select: {
          id: true,
          title: true,
          position: true,
          module: {
            select: {
              id: true,
              name: true,
              subject: { select: { name: true, slug: true, accent: true } },
            },
          },
        },
      },
    },
  });
}
