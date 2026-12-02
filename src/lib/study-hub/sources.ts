import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { MATERIAL_PIPELINE_VERSION, type StudyMaterial, type TimeRef } from "@/lib/ai/material-schema";
import { mergeCoverage, serializeMaterial } from "@/lib/ai/store";
import type { ModuleFlashcardItem } from "./types";

/**
 * Leitura dos materiais individuais de um módulo.
 *
 * Esta camada nunca chama IA e nunca transcreve nada: apenas recupera o que o
 * Assistente de Estudos já produziu e deriva metadados (hash de origem,
 * cobertura, avisos) usados pela consolidação e pela UI.
 */

export type SerializedLessonMaterial = ReturnType<typeof serializeMaterial>;

export type ModuleLessonBase = {
  id: string;
  title: string;
  description: string;
  position: number;
  parentLessonId: string | null;
  durationSec: number | null;
  importStatus: string;
  storageBackend: string;
  driveFileId: string | null;
};

export type ProcessedLesson = {
  lesson: ModuleLessonBase;
  material: SerializedLessonMaterial;
  legacy: boolean;
  stale: boolean;
  timeRefs: Map<string, TimeRef>;
  cards: ModuleFlashcardItem[];
};

export type ModuleSources = {
  module: {
    id: string;
    name: string;
    description: string;
    icon: string;
    accent: string;
    subject: { id: string; name: string; slug: string; accent: string };
  };
  lessons: ModuleLessonBase[];
  processed: ProcessedLesson[];
  processedIds: Set<string>;
  missingLessons: ModuleLessonBase[];
  materialStatusByLesson: Map<string, { status: string; updatedAt: Date; pipelineVersion: string; lastError: string | null }>;
  totalLessons: number;
  sourceHash: string;
  coverage: { start: number; end: number }[];
  warnings: string[];
};

function hashSource(payload: string): string {
  return createHash("sha256").update(payload).digest("hex").slice(0, 40);
}

function materialHasContent(material: SerializedLessonMaterial): boolean {
  return Boolean(
    material.summary?.topics?.length ||
      material.concepts?.length ||
      material.formulas?.length ||
      material.examPoints?.length ||
      material.mindMap?.root,
  );
}

function timeKey(seconds: number): string {
  return (Math.round(seconds * 10) / 10).toFixed(1);
}

function collectTimeRefs(material: SerializedLessonMaterial): Map<string, TimeRef> {
  const map = new Map<string, TimeRef>();
  const add = (time: TimeRef | null | undefined) => {
    if (!time || !Number.isFinite(time.startSec)) return;
    const key = timeKey(time.startSec);
    if (!map.has(key)) map.set(key, time);
  };
  const walkTopic = (topic: StudyMaterial["summary"]["topics"][number]) => {
    add(topic.time);
    for (const example of topic.examples) add(example.time);
    for (const relation of topic.relations) add(relation.time);
    for (const child of topic.children) walkTopic(child);
  };
  for (const topic of material.summary?.topics ?? []) walkTopic(topic);
  for (const concept of material.concepts ?? []) {
    add(concept.time);
    for (const example of concept.examples) add(example.time);
    for (const relation of concept.relations) add(relation.time);
  }
  for (const formula of material.formulas ?? []) add(formula.time);
  for (const point of material.examPoints ?? []) add(point.time);
  for (const item of material.review?.keyPoints ?? []) add(item.time);
  for (const item of material.review?.mustKnowConcepts ?? []) add(item.time);
  for (const item of material.review?.essentialFormulas ?? []) add(item.time);
  for (const item of material.review?.relations ?? []) add(item.time);
  for (const card of material.flashcards ?? []) add(card.time);
  return map;
}

function collectCards(lesson: ModuleLessonBase, material: SerializedLessonMaterial): ModuleFlashcardItem[] {
  return (material.flashcards ?? []).map((card, index) => ({
    ...card,
    id: card.id || `${lesson.id}-card-${index}`,
    key: `${lesson.id}:${card.id || index}`,
    source: { lessonId: lesson.id, lessonTitle: lesson.title },
  }));
}

/** Constrói o bundle de fontes de um módulo, opcionalmente com progresso do aluno. */
export async function loadModuleSources(moduleId: string, userId?: string): Promise<ModuleSources | null> {
  const module = await prisma.module.findUnique({
    where: { id: moduleId },
    select: {
      id: true,
      name: true,
      description: true,
      icon: true,
      accent: true,
      subject: { select: { id: true, name: true, slug: true, accent: true } },
      lessons: {
        orderBy: [{ position: "asc" }, { title: "asc" }],
        select: {
          id: true,
          title: true,
          description: true,
          position: true,
          parentLessonId: true,
          durationSec: true,
          importStatus: true,
          storageBackend: true,
          driveFileId: true,
        },
      },
    },
  });
  if (!module) return null;

  const lessonIds = module.lessons.map((lesson) => lesson.id);
  const [materialRows, transcriptRows] = await Promise.all([
    lessonIds.length
      ? prisma.lessonStudyMaterial.findMany({ where: { lessonId: { in: lessonIds } } })
      : Promise.resolve([]),
    lessonIds.length
      ? prisma.lessonTranscript.findMany({
          where: { lessonId: { in: lessonIds } },
          select: { lessonId: true, status: true, updatedAt: true },
        })
      : Promise.resolve([]),
  ]);

  const transcriptByLesson = new Map(transcriptRows.map((row) => [row.lessonId, row]));
  const materialByLesson = new Map(materialRows.map((row) => [row.lessonId, row]));
  const processed: ProcessedLesson[] = [];
  const warnings: string[] = [];
  const coverageParts: { start: number; end: number }[] = [];

  for (const lesson of module.lessons) {
    const row = materialByLesson.get(lesson.id);
    if (!row || row.status !== "completed") continue;
    const material = serializeMaterial(row);
    if (!materialHasContent(material)) continue;
    const transcript = transcriptByLesson.get(lesson.id);
    const legacy = row.pipelineVersion === "1";
    const stale =
      row.pipelineVersion !== MATERIAL_PIPELINE_VERSION ||
      Boolean(transcript && transcript.updatedAt > row.updatedAt);
    processed.push({
      lesson,
      material,
      legacy,
      stale,
      timeRefs: collectTimeRefs(material),
      cards: collectCards(lesson, material),
    });
    if (material.meta?.coverage?.length) coverageParts.push(...material.meta.coverage);
    if (legacy) {
      warnings.push(`A aula “${lesson.title}” usa um material antigo (v1); reprocesse-a para aproveitar timestamps e a apostila completa.`);
    } else if (stale && transcript) {
      warnings.push(`O material da aula “${lesson.title}” está desatualizado em relação à transcrição atual.`);
    }
  }

  const processedIds = new Set(processed.map((item) => item.lesson.id));
  const missingLessons = module.lessons.filter((lesson) => !processedIds.has(lesson.id));
  if (missingLessons.length) {
    const names = missingLessons.slice(0, 8).map((lesson) => `“${lesson.title}”`).join(", ");
    warnings.push(
      `${missingLessons.length} de ${module.lessons.length} aulas ainda não possuem material de estudo completo${names ? ` (${names}${missingLessons.length > 8 ? "…" : ""})` : ""}.`,
    );
  }
  if (!processed.length) {
    warnings.push("Nenhuma aula deste módulo foi processada pelo Assistente de Estudos ainda.");
  }

  const hashPayload = [
    module.id,
    String(module.lessons.length),
    ...processed
      .map((item) => `${item.lesson.id}|${item.material.updatedAt instanceof Date ? item.material.updatedAt.toISOString() : String(item.material.updatedAt)}|${item.material.transcriptHash ?? ""}|${item.material.pipelineVersion}`)
      .sort(),
  ].join("\n");

  // O parâmetro userId é usado pela UI para cruzar progresso; o hash não depende dele.
  void userId;

  return {
    module: {
      id: module.id,
      name: module.name,
      description: module.description,
      icon: module.icon,
      accent: module.accent,
      subject: module.subject,
    },
    lessons: module.lessons,
    processed,
    processedIds,
    missingLessons,
    materialStatusByLesson: new Map(
      materialRows.map((row) => [
        row.lessonId,
        {
          status: row.status,
          updatedAt: row.updatedAt,
          pipelineVersion: row.pipelineVersion,
          lastError: row.lastError,
        },
      ]),
    ),
    totalLessons: module.lessons.length,
    sourceHash: hashSource(hashPayload),
    coverage: mergeCoverage(coverageParts),
    warnings,
  };
}

/** Busca a referência temporal mais próxima já validada em uma aula. */
export function matchTimeRef(lesson: ProcessedLesson, startSec: number | null | undefined): TimeRef | null {
  if (startSec === null || startSec === undefined || !Number.isFinite(startSec)) return null;
  let bestKey: string | null = null;
  let bestDistance = Infinity;
  for (const [key, time] of lesson.timeRefs) {
    const distance = Math.abs(time.startSec - startSec);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestKey = key;
    }
  }
  if (bestKey === null || bestDistance > 4) return null;
  return lesson.timeRefs.get(bestKey) ?? null;
}

export function sourceHashFor(processed: ProcessedLesson[], totalLessons: number, moduleId: string): string {
  const payload = [
    moduleId,
    String(totalLessons),
    ...processed
      .map((item) => `${item.lesson.id}|${item.material.updatedAt instanceof Date ? item.material.updatedAt.toISOString() : String(item.material.updatedAt)}|${item.material.transcriptHash ?? ""}|${item.material.pipelineVersion}`)
      .sort(),
  ].join("\n");
  return hashSource(payload);
}
