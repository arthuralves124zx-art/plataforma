import { prisma } from "../src/lib/db";
import { isExampleTitle } from "../src/lib/lesson-tree";

/** Liga cada vídeo com "exemplo" no título à última aula fonte do mesmo módulo. */
async function main() {
  const lessons = await prisma.lesson.findMany({
    select: { id: true, moduleId: true, title: true, position: true, parentLessonId: true },
    orderBy: [{ moduleId: "asc" }, { position: "asc" }, { title: "asc" }],
  });

  const updates: { id: string; parentLessonId: string | null }[] = [];
  let moduleId = "";
  let sourceId: string | null = null;
  let orphanFirst = 0;

  for (const lesson of lessons) {
    if (lesson.moduleId !== moduleId) {
      moduleId = lesson.moduleId;
      sourceId = null;
    }

    const isExample = isExampleTitle(lesson.title);
    // Se o módulo começa com um exemplo, ele próprio vira a fonte do bloco.
    if (isExample && !sourceId) orphanFirst++;
    const parent = isExample ? sourceId : null;
    if (!isExample || !sourceId) sourceId = lesson.id;

    if (lesson.parentLessonId !== parent) {
      updates.push({ id: lesson.id, parentLessonId: parent });
    }
  }

  for (let i = 0; i < updates.length; i += 200) {
    const batch = updates.slice(i, i + 200);
    await prisma.$transaction(
      batch.map((item) =>
        prisma.lesson.update({
          where: { id: item.id },
          data: { parentLessonId: item.parentLessonId },
        }),
      ),
    );
  }

  const [aulasFonte, exemplos] = await Promise.all([
    prisma.lesson.count({ where: { parentLessonId: null } }),
    prisma.lesson.count({ where: { parentLessonId: { not: null } } }),
  ]);
  console.log(JSON.stringify({ atualizados: updates.length, aulasFonte, exemplos, orphanFirst }, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
