import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

type Payload = {
  subject: { slug: string; name: string; description: string; icon: string; accent: string; sortOrder: number };
  modules: Array<{ slug: string; name: string; description: string; icon: string; accent: string; front: string; sortOrder: number }>;
  lessons: Array<{
    moduleSlug: string;
    title: string;
    description: string;
    position: number;
    durationSec: number | null;
    sizeBytes: string | null;
    mimeType: string | null;
    thumbnail: string | null;
    storageBackend: string;
    storageKey: string | null;
    driveFileId: string | null;
    telegramMessageId: number | null;
    parentTelegramMessageId: number | null;
    importStatus: string;
  }>;
  files: Array<{
    moduleSlug: string;
    title: string;
    label: string;
    category: string;
    fileName: string;
    position: number;
    sizeBytes: string | null;
    mimeType: string;
    storageBackend: string;
    storageKey: string | null;
    driveFileId: string | null;
    telegramMessageId: number | null;
    importStatus: string;
  }>;
};

function required<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message);
  return value;
}

function bigint(value: string | null): bigint | null {
  return value === null ? null : BigInt(value);
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("uso: tsx scripts/apply-subject-content.ts <arquivo.json>");
  const payload = JSON.parse(readFileSync(file, "utf8")) as Payload;
  const prisma = new PrismaClient();
  const stats = {
    subjectCreated: 0,
    modulesCreated: 0,
    modulesUpdated: 0,
    lessonsCreated: 0,
    lessonsUpdated: 0,
    parentsLinked: 0,
    filesCreated: 0,
    filesUpdated: 0,
  };

  try {
    const existingSubject = await prisma.subject.findUnique({ where: { slug: payload.subject.slug } });
    const subject = existingSubject
      ? await prisma.subject.update({
          where: { id: existingSubject.id },
          data: {
            description: payload.subject.description,
            icon: payload.subject.icon,
            accent: payload.subject.accent,
            sortOrder: payload.subject.sortOrder,
          },
        })
      : await prisma.subject.create({ data: payload.subject });
    if (!existingSubject) stats.subjectCreated += 1;

    const moduleBySlug = new Map<string, string>();
    for (const seed of payload.modules) {
      const existing = await prisma.module.findUnique({
        where: { subjectId_slug: { subjectId: subject.id, slug: seed.slug } },
        select: { id: true },
      });
      const module = existing
        ? await prisma.module.update({
            where: { id: existing.id },
            data: {
              name: seed.name,
              description: seed.description,
              icon: seed.icon,
              accent: seed.accent,
              front: seed.front,
              sortOrder: seed.sortOrder,
            },
          })
        : await prisma.module.create({ data: { ...seed, subjectId: subject.id } });
      if (existing) stats.modulesUpdated += 1;
      else stats.modulesCreated += 1;
      moduleBySlug.set(seed.slug, module.id);
    }

    const lessonIdByKey = new Map<string, string>();
    for (const seed of payload.lessons) {
      const moduleId = required(moduleBySlug.get(seed.moduleSlug), `módulo não encontrado para aula: ${seed.moduleSlug}`);
      const telegramMessageId = required(seed.telegramMessageId, `aula sem telegramMessageId: ${seed.title}`);
      const existing = await prisma.lesson.findUnique({
        where: { moduleId_telegramMessageId: { moduleId, telegramMessageId } },
        select: { id: true },
      });
      const data = {
        title: seed.title,
        description: seed.description,
        position: seed.position,
        durationSec: seed.durationSec,
        sizeBytes: bigint(seed.sizeBytes),
        mimeType: seed.mimeType,
        thumbnail: seed.thumbnail,
        storageBackend: seed.storageBackend,
        storageKey: seed.storageKey,
        driveFileId: seed.driveFileId,
        importStatus: seed.importStatus,
      };
      if (existing) {
        await prisma.lesson.update({ where: { id: existing.id }, data });
        lessonIdByKey.set(`${moduleId}:${telegramMessageId}`, existing.id);
        stats.lessonsUpdated += 1;
      } else {
        const created = await prisma.lesson.create({ data: { ...data, moduleId, telegramMessageId }, select: { id: true } });
        lessonIdByKey.set(`${moduleId}:${telegramMessageId}`, created.id);
        stats.lessonsCreated += 1;
      }
    }

    // Segunda passada: liga aulas de exemplo à aula-mãe depois de todas existirem.
    let parentsLinked = 0;
    for (const seed of payload.lessons) {
      if (seed.parentTelegramMessageId === null) continue;
      const moduleId = required(moduleBySlug.get(seed.moduleSlug), `módulo não encontrado para aula: ${seed.moduleSlug}`);
      const lessonId = required(
        lessonIdByKey.get(`${moduleId}:${required(seed.telegramMessageId, `aula sem telegramMessageId: ${seed.title}`)}`),
        `aula não resolvida: ${seed.title}`,
      );
      const parentId = required(
        lessonIdByKey.get(`${moduleId}:${seed.parentTelegramMessageId}`),
        `aula-mãe não encontrada: ${seed.title}`,
      );
      await prisma.lesson.update({ where: { id: lessonId }, data: { parentLessonId: parentId } });
      parentsLinked += 1;
    }
    stats.parentsLinked = parentsLinked;

    for (const seed of payload.files) {
      const moduleId = required(moduleBySlug.get(seed.moduleSlug), `módulo não encontrado para PDF: ${seed.moduleSlug}`);
      const telegramMessageId = required(seed.telegramMessageId, `PDF sem telegramMessageId: ${seed.fileName}`);
      const existing = await prisma.moduleFile.findUnique({
        where: { moduleId_telegramMessageId: { moduleId, telegramMessageId } },
        select: { id: true },
      });
      const data = {
        title: seed.title,
        label: seed.label,
        category: seed.category,
        fileName: seed.fileName,
        position: seed.position,
        sizeBytes: bigint(seed.sizeBytes),
        mimeType: seed.mimeType,
        storageBackend: seed.storageBackend,
        storageKey: seed.storageKey,
        driveFileId: seed.driveFileId,
        importStatus: seed.importStatus,
      };
      if (existing) {
        await prisma.moduleFile.update({ where: { id: existing.id }, data });
        stats.filesUpdated += 1;
      } else {
        await prisma.moduleFile.create({ data: { ...data, moduleId, telegramMessageId } });
        stats.filesCreated += 1;
      }
    }

    const totals = {
      modules: await prisma.module.count({ where: { subjectId: subject.id } }),
      lessons: await prisma.lesson.count({ where: { module: { subjectId: subject.id } } }),
      files: await prisma.moduleFile.count({ where: { module: { subjectId: subject.id } } }),
    };
    console.log(JSON.stringify({ subject: payload.subject.slug, stats, totals }));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
