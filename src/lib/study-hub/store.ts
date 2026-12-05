import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { toLatex } from "@/lib/math/latex";
import type {
  FavoriteKind,
  FavoriteView,
  ModuleCard,
  ModuleCardListResponse,
  ModuleDetailResponse,
  ModuleLessonRow,
  ModuleMaterialMeta,
  ModuleMaterialSections,
  ModuleMaterialView,
  ModuleSectionId,
  StudyHubSearchHit,
  StudyHubSearchResponse,
  StoredModuleMaterial,
} from "./types";
import { MODULE_FAVORITE_KINDS, MODULE_MATERIAL_PIPELINE_VERSION, MODULE_SECTION_LABEL } from "./types";
import { loadModuleSources, type ModuleSources } from "./sources";

/**
 * Persistência e leitura da Central de Estudos. Mantém toda a conversa com o
 * Prisma em um único lugar, como o store do Assistente de Estudos.
 */

export const MODULE_GENERATION_TTL_MS = 15 * 60_000;

function parseJson<T>(value: string | null): T | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function shortHash(payload: string): string {
  return createHash("sha256").update(payload).digest("hex").slice(0, 40);
}

export type ModuleMaterialRow = {
  id: string;
  moduleId: string;
  status: string;
  pipelineVersion: string;
  sourceHash: string | null;
  completedLessons: number;
  totalLessons: number;
  summaryJson: string | null;
  mindMapJson: string | null;
  formulasJson: string | null;
  conceptsJson: string | null;
  examPointsJson: string | null;
  reviewJson: string | null;
  metaJson: string | null;
  generatedById: string | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export function serializeModuleMaterial(row: ModuleMaterialRow): ModuleMaterialView {
  const summary = parseJson<ModuleMaterialSections["summary"]>(row.summaryJson);
  const concepts = parseJson<ModuleMaterialSections["concepts"]>(row.conceptsJson);
  const parsedFormulas = parseJson<ModuleMaterialSections["formulas"]>(row.formulasJson);
  const formulas = parsedFormulas
    ? parsedFormulas.map((formula) => ({
        ...formula,
        expression: toLatex(formula.expression),
        variables: formula.variables.map((variable) => ({
          ...variable,
          symbol: toLatex(variable.symbol),
          unit: variable.unit ? toLatex(variable.unit) : "",
        })),
      }))
    : null;
  const examPoints = parseJson<ModuleMaterialSections["examPoints"]>(row.examPointsJson);
  const mindMap = parseJson<ModuleMaterialSections["mindMap"]>(row.mindMapJson);
  const review = parseJson<ModuleMaterialSections["review"]>(row.reviewJson);
  const meta = parseJson<ModuleMaterialMeta>(row.metaJson);
  const sections =
    summary && concepts && formulas && examPoints && mindMap && review
      ? { summary, concepts, formulas, examPoints, mindMap, review }
      : null;
  return {
    id: row.id,
    moduleId: row.moduleId,
    status: row.status,
    pipelineVersion: row.pipelineVersion,
    sourceHash: row.sourceHash,
    completedLessons: row.completedLessons,
    totalLessons: row.totalLessons,
    summary: sections?.summary ?? null,
    concepts: sections?.concepts ?? null,
    formulas: sections?.formulas ?? null,
    examPoints: sections?.examPoints ?? null,
    mindMap: sections?.mindMap ?? null,
    review: sections?.review ?? null,
    meta,
    lastError: row.lastError,
    updatedAt: row.updatedAt,
  };
}

function sectionsOf(material: StoredModuleMaterial): ModuleMaterialSections {
  return {
    summary: material.summary,
    concepts: material.concepts,
    formulas: material.formulas,
    examPoints: material.examPoints,
    mindMap: material.mindMap,
    review: material.review,
  };
}

export async function getModuleMaterialRow(moduleId: string) {
  return prisma.moduleStudyMaterial.findUnique({ where: { moduleId } });
}

export async function markModuleMaterialGenerating(input: {
  moduleId: string;
  totalLessons: number;
  completedLessons: number;
  generatedById: string;
}): Promise<boolean> {
  const now = new Date();
  const existing = await prisma.moduleStudyMaterial.findUnique({ where: { moduleId: input.moduleId } });
  if (existing && existing.status === "generating" && now.getTime() - existing.updatedAt.getTime() < MODULE_GENERATION_TTL_MS) {
    return false;
  }
  await prisma.moduleStudyMaterial.upsert({
    where: { moduleId: input.moduleId },
    create: {
      moduleId: input.moduleId,
      status: "generating",
      pipelineVersion: MODULE_MATERIAL_PIPELINE_VERSION,
      totalLessons: input.totalLessons,
      completedLessons: input.completedLessons,
      generatedById: input.generatedById,
    },
    update: {
      status: "generating",
      pipelineVersion: MODULE_MATERIAL_PIPELINE_VERSION,
      totalLessons: input.totalLessons,
      completedLessons: input.completedLessons,
      generatedById: input.generatedById,
      lastError: null,
    },
  });
  return true;
}

export async function saveModuleMaterial(input: {
  moduleId: string;
  material: StoredModuleMaterial;
  generatedById: string;
}) {
  const material = input.material;
  const data = {
    status: "completed",
    pipelineVersion: material.meta.pipelineVersion,
    sourceHash: material.meta.sourceHash,
    completedLessons: material.meta.completedLessons,
    totalLessons: material.meta.totalLessons,
    summaryJson: JSON.stringify(material.summary),
    mindMapJson: JSON.stringify(material.mindMap),
    formulasJson: JSON.stringify(material.formulas),
    conceptsJson: JSON.stringify(material.concepts),
    examPointsJson: JSON.stringify(material.examPoints),
    reviewJson: JSON.stringify(material.review),
    metaJson: JSON.stringify(material.meta),
    generatedById: input.generatedById,
    lastError: null,
  };
  const saved = await prisma.moduleStudyMaterial.upsert({
    where: { moduleId: input.moduleId },
    create: { moduleId: input.moduleId, ...data },
    update: data,
  });
  return serializeModuleMaterial(saved);
}

export async function markModuleMaterialFailed(moduleId: string, message: string) {
  await prisma.moduleStudyMaterial.updateMany({
    where: { moduleId },
    data: { status: "failed", lastError: message.slice(0, 500) },
  });
}

export function isModuleMaterialStale(row: { status: string; sourceHash: string | null; pipelineVersion: string } | null, currentHash: string): boolean {
  if (!row || row.status !== "completed") return false;
  return row.pipelineVersion !== MODULE_MATERIAL_PIPELINE_VERSION || row.sourceHash !== currentHash;
}

/* ── Acesso / histórico ──────────────────────────────────────────────────── */

export async function recordModuleAccess(userId: string, moduleId: string, section: ModuleSectionId) {
  await prisma.moduleStudyAccess.upsert({
    where: { userId_moduleId: { userId, moduleId } },
    create: { userId, moduleId, lastSection: section, viewCount: 1 },
    update: { lastSection: section, lastViewedAt: new Date(), viewCount: { increment: 1 } },
  });
}

/* ── Favoritos ───────────────────────────────────────────────────────────── */

export function isFavoriteKind(value: string): value is FavoriteKind {
  return (MODULE_FAVORITE_KINDS as readonly string[]).includes(value);
}

export async function toggleFavorite(input: {
  userId: string;
  moduleId: string;
  kind: FavoriteKind;
  itemId: string;
  label: string;
  context?: unknown;
}): Promise<{ favorite: boolean }> {
  const where = {
    userId_moduleId_kind_itemId: {
      userId: input.userId,
      moduleId: input.moduleId,
      kind: input.kind,
      itemId: input.itemId,
    },
  };
  const existing = await prisma.studyFavorite.findUnique({ where });
  if (existing) {
    await prisma.studyFavorite.delete({ where });
    return { favorite: false };
  }
  await prisma.studyFavorite.create({
    data: {
      userId: input.userId,
      moduleId: input.moduleId,
      kind: input.kind,
      itemId: input.itemId,
      label: input.label.slice(0, 300),
      contextJson: input.context ? JSON.stringify(input.context).slice(0, 4000) : null,
    },
  });
  return { favorite: true };
}

function parseFavoriteContext(value: string | null): FavoriteView["context"] {
  return parseJson<FavoriteView["context"]>(value);
}

export async function listFavorites(userId: string): Promise<FavoriteView[]> {
  const rows = await prisma.studyFavorite.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  if (!rows.length) return [];
  const moduleIds = [...new Set(rows.map((row) => row.moduleId))];
  const modules = await prisma.module.findMany({
    where: { id: { in: moduleIds } },
    select: { id: true, name: true, subject: { select: { name: true, accent: true } } },
  });
  const byId = new Map(modules.map((module) => [module.id, module]));
  return rows.map((row) => {
    const module = byId.get(row.moduleId);
    return {
      id: row.id,
      moduleId: row.moduleId,
      moduleName: module?.name ?? "Módulo removido",
      subjectName: module?.subject.name ?? "",
      subjectAccent: module?.subject.accent ?? "#8b7cff",
      kind: row.kind as FavoriteKind,
      itemId: row.itemId,
      label: row.label,
      context: parseFavoriteContext(row.contextJson),
      createdAt: row.createdAt,
    };
  });
}

export async function moduleFavoriteItems(userId: string, moduleId: string) {
  return prisma.studyFavorite.findMany({
    where: { userId, moduleId },
    select: { id: true, kind: true, itemId: true, label: true, contextJson: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
}

export function favoriteView(row: {
  id: string;
  moduleId: string;
  kind: string;
  itemId: string;
  label: string;
  contextJson: string | null;
  createdAt: Date;
}): FavoriteView {
  return {
    id: row.id,
    moduleId: row.moduleId,
    moduleName: "",
    subjectName: "",
    subjectAccent: "#8b7cff",
    kind: row.kind as FavoriteKind,
    itemId: row.itemId,
    label: row.label,
    context: parseFavoriteContext(row.contextJson),
    createdAt: row.createdAt,
  };
}

/* ── Flashcards ──────────────────────────────────────────────────────────── */

export async function getFlashcardProgress(userId: string, moduleId: string) {
  const row = await prisma.moduleFlashcardProgress.findUnique({
    where: { userId_moduleId: { userId, moduleId } },
  });
  const seen = parseJson<string[]>(row?.seenJson ?? null) ?? [];
  return { seenKeys: seen.filter((key) => typeof key === "string").slice(0, 5000), lastKey: row?.lastKey ?? null };
}

export async function saveFlashcardProgress(input: {
  userId: string;
  moduleId: string;
  keys: string[];
  lastKey?: string | null;
}) {
  const current = await getFlashcardProgress(input.userId, input.moduleId);
  const merged = [...new Set([...current.seenKeys, ...input.keys.filter((key) => typeof key === "string")])].slice(-5000);
  const row = await prisma.moduleFlashcardProgress.upsert({
    where: { userId_moduleId: { userId: input.userId, moduleId: input.moduleId } },
    create: {
      userId: input.userId,
      moduleId: input.moduleId,
      seenJson: JSON.stringify(merged),
      lastKey: input.lastKey ?? current.lastKey,
    },
    update: {
      seenJson: JSON.stringify(merged),
      lastKey: input.lastKey ?? current.lastKey,
    },
  });
  return { seenKeys: parseJson<string[]>(row.seenJson) ?? [], lastKey: row.lastKey };
}

/* ── Cards de módulo ─────────────────────────────────────────────────────── */

function moduleProcessedHash(input: {
  moduleId: string;
  totalLessons: number;
  rows: { lessonId: string; updatedAt: Date; pipelineVersion: string; transcriptHash: string | null }[];
}): string {
  const payload = [
    input.moduleId,
    String(input.totalLessons),
    ...input.rows
      .map((row) => `${row.lessonId}|${row.updatedAt.toISOString()}|${row.transcriptHash ?? ""}|${row.pipelineVersion}`)
      .sort(),
  ].join("\n");
  return shortHash(payload);
}

export async function listModuleCards(
  userId: string,
  options: { query?: string; subjectId?: string; sort?: "recent" | "name" | "progress" | "materials"; onlyWithMaterials?: boolean } = {},
): Promise<ModuleCardListResponse> {
  const [modules, completedRows, moduleMaterials, accesses, favoriteCounts, progressRows] = await Promise.all([
    prisma.module.findMany({
      // Módulo sem aula não entra na Central de Estudos.
      where: { lessons: { some: {} } },
      select: {
        id: true,
        name: true,
        description: true,
        icon: true,
        accent: true,
        updatedAt: true,
        subject: { select: { id: true, name: true, slug: true, accent: true } },
        _count: { select: { lessons: true } },
      },
    }),
    prisma.lessonStudyMaterial.findMany({
      where: { status: "completed" },
      select: { lessonId: true, updatedAt: true, pipelineVersion: true, transcriptHash: true },
    }),
    prisma.moduleStudyMaterial.findMany({
      select: {
        moduleId: true,
        status: true,
        sourceHash: true,
        pipelineVersion: true,
        completedLessons: true,
        totalLessons: true,
        metaJson: true,
        lastError: true,
        updatedAt: true,
      },
    }),
    prisma.moduleStudyAccess.findMany({ where: { userId } }),
    prisma.studyFavorite.groupBy({ by: ["moduleId"], where: { userId }, _count: { _all: true } }),
    prisma.lessonProgress.findMany({ where: { userId }, select: { lessonId: true, completed: true, percent: true } }),
  ]);

  const processedLessonIds = completedRows.map((row) => row.lessonId);
  const processedLessons = processedLessonIds.length
    ? await prisma.lesson.findMany({ where: { id: { in: processedLessonIds } }, select: { id: true, moduleId: true } })
    : [];
  const moduleByLesson = new Map(processedLessons.map((lesson) => [lesson.id, lesson.moduleId]));
  const processedByModule = new Map<string, typeof completedRows>();
  for (const row of completedRows) {
    const moduleId = moduleByLesson.get(row.lessonId);
    if (!moduleId) continue;
    const list = processedByModule.get(moduleId) ?? [];
    list.push(row);
    processedByModule.set(moduleId, list);
  }

  const progressByModule = new Map<string, { completed: number; percentSum: number; count: number }>();
  if (progressRows.length) {
    const progressLessons = await prisma.lesson.findMany({
      where: { id: { in: progressRows.map((row) => row.lessonId) } },
      select: { id: true, moduleId: true },
    });
    const moduleIdByLesson = new Map(progressLessons.map((lesson) => [lesson.id, lesson.moduleId]));
    for (const row of progressRows) {
      const moduleId = moduleIdByLesson.get(row.lessonId);
      if (!moduleId) continue;
      const bucket = progressByModule.get(moduleId) ?? { completed: 0, percentSum: 0, count: 0 };
      if (row.completed) bucket.completed += 1;
      bucket.percentSum += row.percent;
      bucket.count += 1;
      progressByModule.set(moduleId, bucket);
    }
  }

  const moduleMaterialById = new Map(moduleMaterials.map((row) => [row.moduleId, row]));
  const accessById = new Map(accesses.map((row) => [row.moduleId, row]));
  const favoriteById = new Map(favoriteCounts.map((row) => [row.moduleId, row._count._all]));

  const cards: ModuleCard[] = modules.map((module) => {
    const totalLessons = module._count.lessons;
    const rows = processedByModule.get(module.id) ?? [];
    const processedLessonsCount = rows.length;
    const materialRow = moduleMaterialById.get(module.id);
    const currentHash = moduleProcessedHash({ moduleId: module.id, totalLessons, rows });
    const consolidationStatus = (materialRow?.status ?? "none") as ModuleCard["consolidation"]["status"];
    const meta = parseJson<ModuleMaterialMeta>(materialRow?.metaJson ?? null);
    const stale =
      materialRow?.status === "completed" &&
      (materialRow.pipelineVersion !== MODULE_MATERIAL_PIPELINE_VERSION || materialRow.sourceHash !== currentHash);
    const access = accessById.get(module.id);
    const progress = progressByModule.get(module.id);
    const lastProcessed = rows.reduce<Date | null>((latest, row) => (!latest || row.updatedAt > latest ? row.updatedAt : latest), null);
    const dates = [materialRow?.updatedAt ?? null, lastProcessed, access?.lastViewedAt ?? null].filter(
      (date): date is Date => Boolean(date),
    );
    const lastUpdated = dates.length ? new Date(Math.max(...dates.map((date) => date.getTime()))) : null;
    return {
      id: module.id,
      name: module.name,
      description: module.description,
      icon: module.icon,
      accent: module.accent,
      subject: module.subject,
      totalLessons,
      processedLessons: processedLessonsCount,
      pendingLessons: Math.max(0, totalLessons - processedLessonsCount),
      materialPercent: totalLessons ? Math.round((processedLessonsCount / totalLessons) * 100) : 0,
      consolidation: {
        status: consolidationStatus,
        stale,
        generatedAt: materialRow?.status === "completed" ? materialRow.updatedAt.toISOString() : meta?.generatedAt ?? null,
        partial: Boolean(meta?.partial),
        lastError: materialRow?.lastError ?? null,
      },
      lastUpdatedAt: lastUpdated ? lastUpdated.toISOString() : null,
      lastAccessedAt: access ? access.lastViewedAt.toISOString() : null,
      watchedPercent: progress?.count ? Math.round(progress.percentSum / progress.count) : 0,
      completedLessons: progress?.completed ?? 0,
      favoriteCount: favoriteById.get(module.id) ?? 0,
      hasMaterials: processedLessonsCount > 0,
    };
  });

  const normalized = (options.query ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  const filtered = cards.filter((card) => {
    if (options.subjectId && card.subject.id !== options.subjectId) return false;
    if (options.onlyWithMaterials && !card.hasMaterials) return false;
    if (!normalized) return true;
    const haystack = `${card.name} ${card.description} ${card.subject.name}`
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    return haystack.includes(normalized);
  });

  const sort = options.sort ?? "recent";
  filtered.sort((a, b) => {
    if (sort === "name") return a.name.localeCompare(b.name, "pt-BR");
    if (sort === "progress") return b.watchedPercent - a.watchedPercent;
    if (sort === "materials") return b.materialPercent - a.materialPercent;
    const aTime = a.lastAccessedAt ?? a.lastUpdatedAt ?? "";
    const bTime = b.lastAccessedAt ?? b.lastUpdatedAt ?? "";
    return bTime.localeCompare(aTime);
  });

  const subjectMap = new Map<string, { id: string; name: string; slug: string; accent: string; moduleCount: number }>();
  for (const card of cards) {
    const entry = subjectMap.get(card.subject.id) ?? {
      id: card.subject.id,
      name: card.subject.name,
      slug: card.subject.slug,
      accent: card.subject.accent,
      moduleCount: 0,
    };
    entry.moduleCount += 1;
    subjectMap.set(card.subject.id, entry);
  }

  const recent = [...cards]
    .filter((card) => card.lastAccessedAt)
    .sort((a, b) => (b.lastAccessedAt ?? "").localeCompare(a.lastAccessedAt ?? ""))
    .slice(0, 6);

  return {
    modules: filtered,
    subjects: [...subjectMap.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    recent,
    totals: {
      modules: cards.length,
      withMaterials: cards.filter((card) => card.hasMaterials).length,
      processedLessons: cards.reduce((sum, card) => sum + card.processedLessons, 0),
      totalLessons: cards.reduce((sum, card) => sum + card.totalLessons, 0),
    },
  };
}

/* ── Detalhe do módulo ───────────────────────────────────────────────────── */

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function lessonRows(
  sources: ModuleSources,
  progressByLesson: Map<string, { percent: number; completed: boolean; positionSec: number }>,
): ModuleLessonRow[] {
  const processed = new Map(sources.processed.map((item) => [item.lesson.id, item]));
  return sources.lessons.map((lesson) => {
    const item = processed.get(lesson.id);
    const row = sources.materialStatusByLesson.get(lesson.id);
    const material = item
      ? {
          status: item.material.status,
          updatedAt: item.material.updatedAt instanceof Date ? item.material.updatedAt.toISOString() : String(item.material.updatedAt),
          stale: item.stale,
          legacy: item.legacy,
          conceptCount: item.material.concepts?.length ?? 0,
          formulaCount: item.material.formulas?.length ?? 0,
          cardCount: item.material.flashcards?.length ?? 0,
        }
      : {
          status: row?.status ?? "none",
          updatedAt: row ? row.updatedAt.toISOString() : null,
          stale: false,
          legacy: row?.pipelineVersion === "1",
          conceptCount: 0,
          formulaCount: 0,
          cardCount: 0,
        };
    return {
      id: lesson.id,
      title: lesson.title,
      description: lesson.description,
      position: lesson.position,
      isExample: Boolean(lesson.parentLessonId),
      durationSec: lesson.durationSec,
      importStatus: lesson.importStatus,
      hasVideo: lesson.importStatus === "ready" && (lesson.storageBackend !== "drive" || Boolean(lesson.driveFileId)),
      material,
      progress: progressByLesson.get(lesson.id) ?? null,
    };
  });
}

export async function getModuleDetail(
  moduleId: string,
  userId: string,
  options: { aiConfigured: boolean; aiEnabled: boolean },
): Promise<ModuleDetailResponse | null> {
  const sources = await loadModuleSources(moduleId, userId);
  if (!sources) return null;

  const lessonIds = sources.lessons.map((lesson) => lesson.id);
  const [materialRow, access, favoriteRows, flashcardRow, progressRows] = await Promise.all([
    getModuleMaterialRow(moduleId),
    prisma.moduleStudyAccess.findUnique({ where: { userId_moduleId: { userId, moduleId } } }),
    moduleFavoriteItems(userId, moduleId),
    prisma.moduleFlashcardProgress.findUnique({ where: { userId_moduleId: { userId, moduleId } } }),
    lessonIds.length
      ? prisma.lessonProgress.findMany({
          where: { userId, lessonId: { in: lessonIds } },
          select: { lessonId: true, percent: true, completed: true, positionSec: true },
        })
      : Promise.resolve([]),
  ]);

  const progressByLesson = new Map(
    progressRows.map((row) => [row.lessonId, { percent: row.percent, completed: row.completed, positionSec: row.positionSec }]),
  );
  const currentHash = sources.sourceHash;
  const stale = isModuleMaterialStale(materialRow, currentHash);
  const meta = parseJson<ModuleMaterialMeta>(materialRow?.metaJson ?? null);
  const materialView = materialRow ? serializeModuleMaterial(materialRow) : null;
  const materialSections =
    materialView?.summary && materialView.concepts && materialView.formulas && materialView.examPoints && materialView.mindMap && materialView.review
      ? {
          summary: materialView.summary,
          concepts: materialView.concepts,
          formulas: materialView.formulas,
          examPoints: materialView.examPoints,
          mindMap: materialView.mindMap,
          review: materialView.review,
        }
      : null;

  const flashcards = sources.processed.flatMap((item) => item.cards);
  const seenKeys = parseJson<string[]>(flashcardRow?.seenJson ?? null) ?? [];
  const completedProgress = progressRows.filter((row) => row.completed).length;
  const watchedPercent = progressRows.length
    ? Math.round(progressRows.reduce((sum, row) => sum + row.percent, 0) / progressRows.length)
    : 0;
  const coverageSeconds = (meta?.coverage ?? sources.coverage).reduce(
    (sum, range) => sum + Math.max(0, range.end - range.start),
    0,
  );

  const hasContent = Boolean(materialSections);
  const storedStatus: ModuleDetailResponse["consolidation"]["status"] = materialRow
    ? (materialRow.status as ModuleDetailResponse["consolidation"]["status"])
    : sources.processed.length
      ? "pending"
      : "none";
  // Um registro "completed" sem seções válidas não pode ser apresentado como consolidado.
  const consolidationStatus: ModuleDetailResponse["consolidation"]["status"] =
    storedStatus === "completed" && !hasContent ? "pending" : storedStatus;

  return {
    module: sources.module,
    stats: {
      totalLessons: sources.totalLessons,
      processedLessons: sources.processed.length,
      pendingLessons: sources.missingLessons.length,
      materialPercent: sources.totalLessons
        ? Math.round((sources.processed.length / sources.totalLessons) * 100)
        : 0,
      watchedPercent,
      completedLessons: completedProgress,
      lastAccessSection: (access?.lastSection as ModuleSectionId) ?? "summary",
      lastAccessedAt: access?.lastViewedAt.toISOString() ?? null,
    },
    consolidation: {
      status: consolidationStatus,
      stale,
      partial: Boolean(meta?.partial) || sources.missingLessons.length > 0,
      generatedAt: meta?.generatedAt ?? (materialRow?.status === "completed" ? materialRow.updatedAt.toISOString() : null),
      lastError: materialRow?.lastError ?? null,
      completedLessons: materialRow?.completedLessons ?? sources.processed.length,
      totalLessons: materialRow?.totalLessons ?? sources.totalLessons,
      processedLessonIds: meta?.processedLessonIds ?? sources.processed.map((item) => item.lesson.id),
      missingLessonIds: meta?.missingLessonIds ?? sources.missingLessons.map((lesson) => lesson.id),
      coverageSeconds,
      warnings: [...new Set([...(meta?.warnings ?? []), ...sources.warnings])],
      canGenerate: options.aiConfigured && options.aiEnabled && sources.processed.length > 0,
      blockedReason: !options.aiEnabled
        ? "O Assistente de Estudos está desligado neste ambiente."
        : !options.aiConfigured
          ? "A chave do Gemini não está configurada neste ambiente."
          : sources.processed.length === 0
            ? "Nenhuma aula deste módulo foi processada pelo Assistente de Estudos ainda."
            : null,
      material: materialSections,
    },
    lessons: lessonRows(sources, progressByLesson),
    flashcards,
    favorites: favoriteRows.map((row) =>
      favoriteView({
        id: row.id,
        moduleId,
        kind: row.kind,
        itemId: row.itemId,
        label: row.label,
        contextJson: row.contextJson,
        createdAt: row.createdAt,
      }),
    ),
    flashcardProgress: {
      seenKeys: seenKeys.filter((key) => typeof key === "string").slice(-5000),
      lastKey: flashcardRow?.lastKey ?? null,
    },
  };
}

/** Material individual de uma aula, carregado sob demanda na seção "Por aula". */
export async function getLessonMaterialForHub(moduleId: string, lessonId: string) {
  const lesson = await prisma.lesson.findFirst({
    where: { id: lessonId, moduleId },
    select: { id: true, title: true, description: true, position: true, durationSec: true, updatedAt: true },
  });
  if (!lesson) return null;
  const row = await prisma.lessonStudyMaterial.findUnique({ where: { lessonId } });
  if (!row || row.status !== "completed") return { lesson, material: null, stale: false };
  const material = (await import("@/lib/ai/store")).serializeMaterial(row);
  const transcript = await prisma.lessonTranscript.findUnique({ where: { lessonId }, select: { updatedAt: true } });
  const stale =
    row.pipelineVersion !== "2.0.0" || Boolean(transcript && transcript.updatedAt > row.updatedAt);
  return { lesson, material, stale };
}

/* ── Busca inteligente ───────────────────────────────────────────────────── */

function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function snippet(text: string, index: number, length = 170): string {
  if (index < 0) return text.slice(0, length);
  const start = Math.max(0, index - 60);
  const end = Math.min(text.length, start + length);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

export async function searchStudyHub(query: string, userId: string): Promise<StudyHubSearchResponse> {
  const q = normalizeSearch(query.trim());
  if (q.length < 2) return { query, hits: [], total: 0, truncated: false };

  const [modules, moduleMaterials, lessonMaterialRows] = await Promise.all([
    prisma.module.findMany({
      where: { lessons: { some: {} } },
      select: { id: true, name: true, subject: { select: { name: true, accent: true } } },
    }),
    prisma.moduleStudyMaterial.findMany({ where: { status: "completed" } }),
    prisma.lessonStudyMaterial.findMany({ where: { status: "completed" }, select: { lessonId: true } }),
  ]);
  const materialLessonIds = [...new Set(lessonMaterialRows.map((row) => row.lessonId))];
  const lessons = materialLessonIds.length
    ? await prisma.lesson.findMany({
        where: { id: { in: materialLessonIds } },
        select: {
          id: true,
          title: true,
          description: true,
          moduleId: true,
          module: { select: { name: true, subject: { select: { name: true, accent: true } } } },
        },
      })
    : [];

  const moduleById = new Map(modules.map((module) => [module.id, module]));
  void userId;
  const hits: StudyHubSearchHit[] = [];
  const seen = new Set<string>();
  const push = (hit: StudyHubSearchHit) => {
    const key = `${hit.type}:${hit.id}:${hit.moduleId}:${hit.lessonId ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push(hit);
  };

  const matches = (text: string) => {
    const normalized = normalizeSearch(text);
    const index = normalized.indexOf(q);
    return index >= 0 ? index : -1;
  };

  for (const module of modules) {
    const index = matches(module.name);
    if (index < 0) continue;
    push({
      type: "module",
      id: module.id,
      title: module.name,
      snippet: module.subject.name,
      moduleId: module.id,
      moduleName: module.name,
      subjectName: module.subject.name,
      subjectAccent: module.subject.accent,
      lessonId: null,
      lessonTitle: null,
      startSec: null,
      section: "summary",
      score: 500 - index,
    });
  }

  for (const row of moduleMaterials) {
    const material = serializeModuleMaterial(row);
    const module = moduleById.get(row.moduleId);
    if (!material.summary) continue;
    const base = {
      moduleId: row.moduleId,
      moduleName: module?.name ?? "Módulo",
      subjectName: module?.subject.name ?? "",
      subjectAccent: module?.subject.accent ?? "#8b7cff",
    };

    const index = matches(material.summary.overview);
    if (index >= 0) {
      push({
        ...base,
        type: "module",
        id: `${row.moduleId}:overview`,
        title: `Resumo de ${module?.name ?? "módulo"}`,
        snippet: snippet(material.summary.overview, index),
        lessonId: null,
        lessonTitle: null,
        startSec: null,
        section: "summary",
        score: 460 - index,
      });
    }

    const walkTopic = (topic: (typeof material.summary.topics)[number]) => {
      const topicIndex = matches(`${topic.title} ${topic.explanation} ${topic.keyIdea}`);
      if (topicIndex >= 0) {
        push({
          ...base,
          type: "topic",
          id: topic.id,
          title: topic.title,
          snippet: snippet(`${topic.explanation} ${topic.keyIdea}`.trim(), topicIndex),
          lessonId: topic.source?.lessonId ?? null,
          lessonTitle: topic.source?.lessonTitle ?? null,
          startSec: topic.time?.startSec ?? null,
          section: "summary",
          score: 420 - topicIndex,
        });
      }
      topic.children.forEach(walkTopic);
    };
    material.summary.topics.forEach(walkTopic);

    for (const concept of material.concepts ?? []) {
      const conceptIndex = matches(`${concept.term} ${concept.definition} ${concept.explanation}`);
      if (conceptIndex < 0) continue;
      push({
        ...base,
        type: "concept",
        id: concept.id,
        title: concept.term,
        snippet: snippet(`${concept.definition} ${concept.explanation}`.trim(), conceptIndex),
        lessonId: concept.source?.lessonId ?? null,
        lessonTitle: concept.source?.lessonTitle ?? null,
        startSec: concept.time?.startSec ?? null,
        section: "concepts",
        score: 380 - conceptIndex,
      });
    }

    for (const formula of material.formulas ?? []) {
      const formulaIndex = matches(`${formula.name} ${formula.expression} ${formula.whenToUse} ${formula.interpretation}`);
      if (formulaIndex < 0) continue;
      push({
        ...base,
        type: "formula",
        id: formula.id,
        title: formula.name,
        snippet: snippet(`${formula.expression} — ${formula.whenToUse}`.trim(), formulaIndex),
        lessonId: formula.source?.lessonId ?? null,
        lessonTitle: formula.source?.lessonTitle ?? null,
        startSec: formula.time?.startSec ?? null,
        section: "formulas",
        score: 360 - formulaIndex,
      });
    }

    for (const point of material.examPoints ?? []) {
      const pointIndex = matches(point.text);
      if (pointIndex < 0) continue;
      push({
        ...base,
        type: "exam_point",
        id: point.id,
        title: `${MODULE_SECTION_LABEL.examPoints}: ${point.text.slice(0, 60)}`,
        snippet: snippet(point.text, pointIndex),
        lessonId: point.source?.lessonId ?? null,
        lessonTitle: point.source?.lessonTitle ?? null,
        startSec: point.time?.startSec ?? null,
        section: "examPoints",
        score: 330 - pointIndex,
      });
    }

    const reviewGroups = [
      ["keyPoints", material.review?.keyPoints ?? []],
      ["mustKnowConcepts", material.review?.mustKnowConcepts ?? []],
      ["essentialFormulas", material.review?.essentialFormulas ?? []],
      ["relations", material.review?.relations ?? []],
    ] as const;
    for (const [group, items] of reviewGroups) {
      for (const item of items) {
        const itemIndex = matches(item.text);
        if (itemIndex < 0) continue;
        push({
          ...base,
          type: "review",
          id: `${group}:${item.id}`,
          title: "Revisão geral",
          snippet: snippet(item.text, itemIndex),
          lessonId: item.source?.lessonId ?? null,
          lessonTitle: item.source?.lessonTitle ?? null,
          startSec: item.time?.startSec ?? null,
          section: "review",
          score: 300 - itemIndex,
        });
      }
    }
  }

  for (const lesson of lessons) {
    const index = matches(`${lesson.title} ${lesson.description}`);
    if (index < 0) continue;
    push({
      type: "lesson",
      id: lesson.id,
      title: lesson.title,
      snippet: snippet(`${lesson.title} ${lesson.description}`.trim(), index),
      moduleId: lesson.moduleId,
      moduleName: lesson.module.name,
      subjectName: lesson.module.subject.name,
      subjectAccent: lesson.module.subject.accent,
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      startSec: null,
      section: "lessons",
      score: 260 - index,
    });
  }

  const ordered = hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, "pt-BR"));
  const limited = ordered.slice(0, 60);
  return { query, hits: limited, total: ordered.length, truncated: ordered.length > limited.length };
}
