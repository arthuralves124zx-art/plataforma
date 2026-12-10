import { prisma } from "./db";
import { ApiError } from "./http";

export async function getCatalog() {
  const subjects = await prisma.subject.findMany({
    // Matérias sem nenhuma aula não são disponibilizadas na plataforma.
    where: { modules: { some: { lessons: { some: {} } } } },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: {
      _count: { select: { modules: true } },
      modules: {
        // Módulo vazio (só existe no seed) também não é disponibilizado.
        where: { lessons: { some: {} } },
        include: {
          _count: { select: { lessons: true, files: true } },
          lessons: { select: { parentLessonId: true } },
        },
      },
    },
  });
  return subjects.map((subject) => {
    const sources = subject.modules.flatMap((module) => module.lessons.filter((l) => !l.parentLessonId));
    return {
      ...subject,
      modules: subject.modules.map(({ lessons, _count, ...module }) => ({
        ...module,
        lessonCount: lessons.filter((l) => !l.parentLessonId).length,
        exampleCount: lessons.filter((l) => l.parentLessonId).length,
        fileCount: _count.files,
      })),
      lessonCount: sources.length,
      exampleCount: subject.modules.reduce((sum, module) => sum + module._count.lessons, 0) - sources.length,
      fileCount: subject.modules.reduce((sum, module) => sum + module._count.files, 0),
    };
  });
}

export async function getSubject(slugOrId: string) {
  const subject = await prisma.subject.findFirst({
    // Matéria sem aula não é disponibilizada, mesmo por acesso direto.
    where: {
      OR: [{ id: slugOrId }, { slug: slugOrId }],
      modules: { some: { lessons: { some: {} } } },
    },
    include: {
      modules: {
        // Um módulo sem aula não aparece na matéria nem na contagem de módulos.
        where: { lessons: { some: {} } },
        orderBy: [{ front: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
        include: { _count: { select: { lessons: true, files: true } }, lessons: { select: { id: true, parentLessonId: true } } },
      },
    },
  });
  if (!subject) throw new ApiError(404, "Matéria não encontrada.");
  return subject;
}

export async function getModuleWithLessons(moduleId: string, userId: string) {
  const module = await prisma.module.findUnique({
    where: { id: moduleId },
    include: {
      subject: true,
      lessons: { orderBy: [{ position: "asc" }, { title: "asc" }] },
      files: { orderBy: [{ category: "asc" }, { position: "asc" }] },
    },
  });
  if (!module) throw new ApiError(404, "Módulo não encontrado.");
  const progress = await prisma.lessonProgress.findMany({
    where: { userId, lessonId: { in: module.lessons.map((l) => l.id) } },
  });
  const byLesson = new Map(progress.map((p) => [p.lessonId, p]));
  const lessons = module.lessons.map((lesson) => ({
    ...lesson,
    sizeBytes: lesson.sizeBytes ? Number(lesson.sizeBytes) : null,
    progress: byLesson.get(lesson.id)
      ? {
          positionSec: byLesson.get(lesson.id)!.positionSec,
          percent: byLesson.get(lesson.id)!.percent,
          completed: byLesson.get(lesson.id)!.completed,
        }
      : null,
  }));
  const sources = lessons.filter((l) => !l.parentLessonId);
  const examplesByParent = new Map<string, typeof lessons>();
  for (const lesson of lessons) {
    if (!lesson.parentLessonId) continue;
    const group = examplesByParent.get(lesson.parentLessonId) ?? [];
    group.push(lesson);
    examplesByParent.set(lesson.parentLessonId, group);
  }
  const sections = sources.map((source) => ({
    ...source,
    examples: examplesByParent.get(source.id) ?? [],
  }));
  const completed = sources.filter((l) => l.progress?.completed).length;
  const files = module.files.map((file) => ({
    ...file,
    sizeBytes: file.sizeBytes ? Number(file.sizeBytes) : null,
  }));
  return {
    ...module,
    files,
    materialFiles: files.filter((f) => f.category === "material"),
    exerciseFiles: files.filter((f) => f.category === "exercises"),
    deepeningFiles: files.filter((f) => f.category === "deepening"),
    lessons,
    sections,
    stats: {
      total: sources.length,
      completed,
      percent: sources.length ? Math.round((completed / sources.length) * 100) : 0,
      examples: lessons.length - sources.length,
    },
  };
}

export async function getLessonForUser(lessonId: string, userId: string) {
  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    include: { module: { include: { subject: true } } },
  });
  if (!lesson) throw new ApiError(404, "Aula não encontrada.");
  const progress = await prisma.lessonProgress.findUnique({
    where: { userId_lessonId: { userId, lessonId } },
  });
  const siblings = await prisma.lesson.findMany({
    where: { moduleId: lesson.moduleId },
    orderBy: [{ position: "asc" }, { title: "asc" }],
    select: { id: true, title: true, position: true, durationSec: true, importStatus: true, parentLessonId: true },
  });
  const index = siblings.findIndex((item) => item.id === lesson.id);
  const [parent, examples] = await Promise.all([
    lesson.parentLessonId
      ? prisma.lesson.findUnique({
          where: { id: lesson.parentLessonId },
          select: { id: true, title: true, position: true },
        })
      : Promise.resolve(null),
    prisma.lesson.findMany({
      where: { moduleId: lesson.moduleId, parentLessonId: lesson.parentLessonId ?? lesson.id },
      orderBy: [{ position: "asc" }, { title: "asc" }],
      select: { id: true, title: true, position: true, durationSec: true, importStatus: true },
    }),
  ]);
  return {
    ...lesson,
    sizeBytes: lesson.sizeBytes ? Number(lesson.sizeBytes) : null,
    progress: progress
      ? { positionSec: progress.positionSec, percent: progress.percent, completed: progress.completed }
      : null,
    parent,
    examples,
    siblings,
    nextLessonId: index >= 0 ? siblings[index + 1]?.id ?? null : null,
    prevLessonId: index > 0 ? siblings[index - 1]?.id ?? null : null,
  };
}

export async function getDashboard(userId: string) {
  const [subjects, recent, progressRows, moduleRows, activityCount] = await Promise.all([
    getCatalog(),
    prisma.watchActivity.findMany({
      where: { userId },
      orderBy: { watchedAt: "desc" },
      take: 12,
      include: { lesson: { include: { module: { include: { subject: true } } } } },
    }),
    prisma.lessonProgress.findMany({ where: { userId } }),
    prisma.module.findMany({
      where: { lessons: { some: {} } },
      orderBy: { updatedAt: "desc" },
      take: 6,
      include: {
        subject: true,
        _count: { select: { lessons: true } },
        lessons: { select: { id: true, parentLessonId: true } },
      },
    }),
    prisma.watchActivity.count({ where: { userId } }),
  ]);

  const seen = new Set<string>();
  const continueWatching = recent
    .filter((activity) => {
      if (seen.has(activity.lessonId)) return false;
      seen.add(activity.lessonId);
      return true;
    })
    .slice(0, 4)
    .map((activity) => {
      const progress = progressRows.find((p) => p.lessonId === activity.lessonId);
      return {
        lessonId: activity.lessonId,
        title: activity.lesson.title,
        moduleName: activity.lesson.module.name,
        subjectName: activity.lesson.module.subject.name,
        subjectAccent: activity.lesson.module.subject.accent,
        positionSec: progress?.positionSec ?? activity.positionSec,
        durationSec: activity.lesson.durationSec,
        percent: progress?.percent ?? 0,
        completed: progress?.completed ?? false,
        watchedAt: activity.watchedAt,
      };
    });

  const sourceLessons = await prisma.lesson.findMany({
    where: { parentLessonId: null },
    select: { id: true, importStatus: true },
  });
  const sourceIds = new Set(sourceLessons.map((l) => l.id));
  const totalLessons = sourceLessons.filter((l) => l.importStatus === "ready").length;
  const completedLessons = progressRows.filter((p) => p.completed && sourceIds.has(p.lessonId)).length;
  const watchedSeconds = progressRows.reduce((sum, p) => sum + p.positionSec, 0);

  return {
    subjects,
    continueWatching,
    recentActivity: recent.slice(0, 6).map((activity) => ({
      lessonId: activity.lessonId,
      title: activity.lesson.title,
      subjectName: activity.lesson.module.subject.name,
      watchedAt: activity.watchedAt,
    })),
    modules: moduleRows.map((module) => {
      const sources = module.lessons.filter((l) => !l.parentLessonId);
      const done = progressRows.filter(
        (p) => sources.some((l) => l.id === p.lessonId) && p.completed,
      ).length;
      return {
        id: module.id,
        name: module.name,
        accent: module.accent,
        subjectName: module.subject.name,
        subjectSlug: module.subject.slug,
        lessonCount: sources.length,
        exampleCount: module._count.lessons - sources.length,
        completed: done,
        percent: sources.length ? Math.round((done / sources.length) * 100) : 0,
      };
    }),
    stats: {
      totalLessons,
      completedLessons,
      overallPercent: totalLessons ? Math.round((completedLessons / totalLessons) * 100) : 0,
      watchedHours: Math.round((watchedSeconds / 3600) * 10) / 10,
      activities: activityCount,
    },
  };
}

/** SQLite não suporta `mode: insensitive`, e LIKE só ignora maiúsculas ASCII. */
function normalizeSearch(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export async function searchCatalog(query: string) {
  const q = normalizeSearch(query.trim());
  if (q.length < 2) return { lessons: [], modules: [], subjects: [] };

  // A normalização é feita em memória para funcionar com acentos em SQLite.
  const [lessons, modules, subjects] = await Promise.all([
    prisma.lesson.findMany({
      select: {
        id: true,
        title: true,
        description: true,
        durationSec: true,
        module: { select: { name: true, subject: { select: { name: true, accent: true } } } },
      },
    }),
    prisma.module.findMany({
      where: { lessons: { some: {} } },
      include: {
        subject: true,
        _count: { select: { lessons: true } },
        lessons: { select: { parentLessonId: true } },
      },
    }),
    prisma.subject.findMany({ where: { modules: { some: { lessons: { some: {} } } } } }),
  ]);

  const matches = (...values: Array<string | null | undefined>) =>
    values.some((value) => value != null && normalizeSearch(value).includes(q));

  return {
    lessons: lessons
      .filter((l) => matches(l.title, l.description))
      .slice(0, 30)
      .map((l) => ({
        id: l.id,
        title: l.title,
        moduleName: l.module.name,
        subjectName: l.module.subject.name,
        subjectAccent: l.module.subject.accent,
        durationSec: l.durationSec,
      })),
    modules: modules
      .filter((m) => matches(m.name, m.description))
      .slice(0, 20)
      .map((m) => ({
        id: m.id,
        name: m.name,
        subjectName: m.subject.name,
        lessonCount: m.lessons.filter((l) => !l.parentLessonId).length,
        exampleCount: m.lessons.filter((l) => l.parentLessonId).length,
      })),
    subjects: subjects
      .filter((s) => matches(s.name, s.description))
      .slice(0, 10)
      .map((s) => ({ id: s.id, name: s.name, slug: s.slug, accent: s.accent })),
  };
}
