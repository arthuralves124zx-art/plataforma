import type {
  StudyConcept,
  StudyExamPoint,
  StudyFlashcard,
  StudyFormula,
  StudyMindMap,
  StudyReview,
  StudySourceRef,
  StudySummary,
} from "@/lib/ai/material-schema";

/**
 * Contratos da Central de Estudos.
 *
 * A Central não regrava videoaulas: ela lê os materiais já produzidos pelo
 * Assistente de Estudos e consolida o conteúdo por módulo. Este arquivo contém
 * apenas os tipos compartilhados entre servidor, rotas e UI.
 */

export const MODULE_MATERIAL_PIPELINE_VERSION = "1.0.0";

export const MODULE_SECTIONS = [
  "summary",
  "mindMap",
  "formulas",
  "concepts",
  "examPoints",
  "review",
  "flashcards",
  "lessons",
] as const;

export type ModuleSectionId = (typeof MODULE_SECTIONS)[number];

export const MODULE_SECTION_LABEL: Record<ModuleSectionId, string> = {
  summary: "Resumo geral",
  mindMap: "Mapas mentais",
  formulas: "Fórmulas",
  concepts: "Conceitos",
  examPoints: "Pontos para prova",
  review: "Revisão geral",
  flashcards: "Flashcards",
  lessons: "Por aula",
};

export type ModuleMaterialSections = {
  summary: StudySummary;
  concepts: StudyConcept[];
  formulas: StudyFormula[];
  examPoints: StudyExamPoint[];
  mindMap: StudyMindMap;
  review: StudyReview;
};

export type ModuleMaterialMeta = {
  pipelineVersion: string;
  sourceHash: string;
  completedLessons: number;
  totalLessons: number;
  processedLessonIds: string[];
  missingLessonIds: string[];
  coverage: { start: number; end: number }[];
  warnings: string[];
  generatedAt: string;
  partial: boolean;
};

export type StoredModuleMaterial = ModuleMaterialSections & { meta: ModuleMaterialMeta };

export type ModuleMaterialView = {
  id: string;
  moduleId: string;
  status: string;
  pipelineVersion: string;
  sourceHash: string | null;
  completedLessons: number;
  totalLessons: number;
  summary: StudySummary | null;
  concepts: StudyConcept[] | null;
  formulas: StudyFormula[] | null;
  examPoints: StudyExamPoint[] | null;
  mindMap: StudyMindMap | null;
  review: StudyReview | null;
  meta: ModuleMaterialMeta | null;
  lastError: string | null;
  updatedAt: string | Date;
};

export const MODULE_FAVORITE_KINDS = ["formula", "concept", "topic", "exam_point", "review", "mind_map"] as const;
export type FavoriteKind = (typeof MODULE_FAVORITE_KINDS)[number];

export const FAVORITE_KIND_LABEL: Record<FavoriteKind, string> = {
  formula: "Fórmula",
  concept: "Conceito",
  topic: "Tópico",
  exam_point: "Ponto para prova",
  review: "Revisão",
  mind_map: "Mapa mental",
};

export type FavoriteView = {
  id: string;
  moduleId: string;
  moduleName: string;
  subjectName: string;
  subjectAccent: string;
  kind: FavoriteKind;
  itemId: string;
  label: string;
  context: { lessonId?: string; lessonTitle?: string; startSec?: number; moduleSection?: ModuleSectionId } | null;
  createdAt: string | Date;
};

export type ModuleCard = {
  id: string;
  name: string;
  description: string;
  icon: string;
  accent: string;
  subject: { id: string; name: string; slug: string; accent: string };
  totalLessons: number;
  processedLessons: number;
  pendingLessons: number;
  materialPercent: number;
  consolidation: {
    status: "none" | "pending" | "generating" | "completed" | "failed";
    stale: boolean;
    generatedAt: string | null;
    partial: boolean;
    lastError: string | null;
  };
  lastUpdatedAt: string | null;
  lastAccessedAt: string | null;
  watchedPercent: number;
  completedLessons: number;
  favoriteCount: number;
  hasMaterials: boolean;
};

export type ModuleLessonRow = {
  id: string;
  title: string;
  description: string;
  position: number;
  isExample: boolean;
  durationSec: number | null;
  importStatus: string;
  hasVideo: boolean;
  material: {
    status: string;
    updatedAt: string | null;
    stale: boolean;
    legacy: boolean;
    conceptCount: number;
    formulaCount: number;
    cardCount: number;
  };
  progress: { percent: number; completed: boolean; positionSec: number } | null;
};

export type ModuleDetailResponse = {
  module: {
    id: string;
    name: string;
    description: string;
    icon: string;
    accent: string;
    subject: { id: string; name: string; slug: string; accent: string };
  };
  stats: {
    totalLessons: number;
    processedLessons: number;
    pendingLessons: number;
    materialPercent: number;
    watchedPercent: number;
    completedLessons: number;
    lastAccessSection: ModuleSectionId;
    lastAccessedAt: string | null;
  };
  consolidation: {
    status: "none" | "pending" | "generating" | "completed" | "failed";
    stale: boolean;
    partial: boolean;
    generatedAt: string | null;
    lastError: string | null;
    completedLessons: number;
    totalLessons: number;
    processedLessonIds: string[];
    missingLessonIds: string[];
    coverageSeconds: number;
    warnings: string[];
    canGenerate: boolean;
    blockedReason: string | null;
    material: ModuleMaterialSections | null;
  };
  lessons: ModuleLessonRow[];
  flashcards: ModuleFlashcardItem[];
  favorites: FavoriteView[];
  flashcardProgress: { seenKeys: string[]; lastKey: string | null };
};

export type ModuleFlashcardItem = StudyFlashcard & {
  key: string;
  source: StudySourceRef;
};

export type ModuleCardListResponse = {
  modules: ModuleCard[];
  subjects: { id: string; name: string; slug: string; accent: string; moduleCount: number }[];
  recent: ModuleCard[];
  totals: {
    modules: number;
    withMaterials: number;
    processedLessons: number;
    totalLessons: number;
  };
};

export type StudyHubSearchHit = {
  type: "module" | "topic" | "concept" | "formula" | "exam_point" | "review" | "flashcard" | "lesson";
  id: string;
  title: string;
  snippet: string;
  moduleId: string;
  moduleName: string;
  subjectName: string;
  subjectAccent: string;
  lessonId: string | null;
  lessonTitle: string | null;
  startSec: number | null;
  section: ModuleSectionId;
  score: number;
};

export type StudyHubSearchResponse = {
  query: string;
  hits: StudyHubSearchHit[];
  total: number;
  truncated: boolean;
};
