import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

async function main() {
  const p = new PrismaClient();
  const subject = await p.subject.findUnique({ where: { slug: "calculo" } });
  if (!subject) throw new Error("matéria calculo não encontrada no banco local");
  const modules = await p.module.findMany({ where: { subjectId: subject.id }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
  const lessons = await p.lesson.findMany({ where: { module: { subjectId: subject.id } }, orderBy: [{ moduleId: "asc" }, { position: "asc" }] });
  const files = await p.moduleFile.findMany({ where: { module: { subjectId: subject.id } }, orderBy: [{ moduleId: "asc" }, { position: "asc" }] });
  const payload = {
    exportedAt: new Date().toISOString(),
    subject: {
      slug: subject.slug,
      name: subject.name,
      description: subject.description,
      icon: subject.icon,
      accent: subject.accent,
      sortOrder: subject.sortOrder,
    },
    modules: modules.map((m) => ({
      slug: m.slug,
      name: m.name,
      description: m.description,
      icon: m.icon,
      accent: m.accent,
      front: m.front,
      sortOrder: m.sortOrder,
    })),
    lessons: lessons.map((l) => ({
      moduleSlug: modules.find((m) => m.id === l.moduleId)?.slug ?? "",
      title: l.title,
      description: l.description,
      position: l.position,
      durationSec: l.durationSec,
      sizeBytes: l.sizeBytes ? String(l.sizeBytes) : null,
      mimeType: l.mimeType,
      thumbnail: l.thumbnail,
      storageBackend: l.storageBackend,
      storageKey: l.storageKey,
      driveFileId: l.driveFileId,
      telegramMessageId: l.telegramMessageId,
      parentTelegramMessageId: l.parentLessonId ? (lessons.find((row) => row.id === l.parentLessonId)?.telegramMessageId ?? null) : null,
      importStatus: l.importStatus,
    })),
    files: files.map((f) => ({
      moduleSlug: modules.find((m) => m.id === f.moduleId)?.slug ?? "",
      title: f.title,
      label: f.label,
      category: f.category,
      fileName: f.fileName,
      position: f.position,
      sizeBytes: f.sizeBytes ? String(f.sizeBytes) : null,
      mimeType: f.mimeType,
      storageBackend: f.storageBackend,
      storageKey: f.storageKey,
      driveFileId: f.driveFileId,
      telegramMessageId: f.telegramMessageId,
      importStatus: f.importStatus,
    })),
  };
  writeFileSync(process.argv[2] ?? "calculo-export.json", JSON.stringify(payload, null, 1), "utf8");
  console.log(
    JSON.stringify({
      modules: payload.modules.length,
      lessons: payload.lessons.length,
      files: payload.files.length,
      lessonsWithoutDriveId: payload.lessons.filter((l) => !l.driveFileId).length,
      lessonsWithoutTelegramId: payload.lessons.filter((l) => l.telegramMessageId == null).length,
    }),
  );
  await p.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
