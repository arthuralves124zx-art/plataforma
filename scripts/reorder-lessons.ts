import { prisma } from "../src/lib/db";
import { lessonNumberFromTitle, sortLessonsByTitleNumber } from "../src/lib/lesson-order";

const dryRun = process.argv.includes("--dry-run");
const subjectFilter = process.argv
  .find((argument) => argument.startsWith("--subject="))
  ?.split("=")[1];

async function main() {
  const modules = await prisma.module.findMany({
    where: subjectFilter ? { subject: { slug: subjectFilter } } : undefined,
    select: { id: true, name: true, subject: { select: { name: true } } },
    orderBy: [{ subject: { name: "asc" } }, { name: "asc" }],
  });

  let changedModules = 0;
  let repositioned = 0;
  let skippedExamples = 0;
  let skippedSmall = 0;
  let skippedDuplicates = 0;

  for (const module of modules) {
    const lessons = await prisma.lesson.findMany({
      where: { moduleId: module.id },
      orderBy: [{ position: "asc" }, { title: "asc" }],
      select: { id: true, title: true, position: true, parentLessonId: true },
    });

    // Módulos com exemplos mantêm o agrupamento atual; a sequência de aulas
    // fonte desses módulos já está correta.
    if (lessons.some((lesson) => lesson.parentLessonId)) {
      skippedExamples += 1;
      continue;
    }

    const numbered = lessons.filter((lesson) => lessonNumberFromTitle(lesson.title) !== null);
    if (numbered.length < 2) {
      skippedSmall += 1;
      continue;
    }

    const numbers = numbered.map((lesson) => lessonNumberFromTitle(lesson.title)!);
    if (new Set(numbers).size !== numbers.length) {
      // Numeração repetida (ex.: aula extra com "#1"): ambígua, não mexer.
      skippedDuplicates += 1;
      continue;
    }

    const ordered = sortLessonsByTitleNumber(lessons);
    const orderChanged = ordered.some((lesson, index) => lesson.id !== lessons[index]?.id);
    const positionChanged = ordered.some((lesson, index) => lesson.position !== index);
    if (!orderChanged && !positionChanged) continue;

    changedModules += 1;
    repositioned += ordered.filter((lesson, index) => lesson.position !== index).length;

    const preview = (items: typeof lessons) =>
      items
        .slice(0, 8)
        .map((lesson) => `#${lessonNumberFromTitle(lesson.title) ?? "?"}`)
        .join(" ");

    console.log(`\n${module.subject.name} | ${module.name}`);
    console.log(`  antes:  ${preview(lessons)}`);
    console.log(`  depois: ${preview(ordered)}`);

    if (!dryRun) {
      await prisma.$transaction(
        ordered.map((lesson, index) =>
          prisma.lesson.update({ where: { id: lesson.id }, data: { position: index } }),
        ),
      );
    }
  }

  console.log(
    `\n${dryRun ? "[dry-run] " : ""}Módulos ajustados: ${changedModules}; ` +
      `aulas reposicionadas: ${repositioned}; módulos com exemplos (ignorados): ${skippedExamples}; ` +
      `numeração repetida (ignorados): ${skippedDuplicates}; sem numeração suficiente: ${skippedSmall}.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
