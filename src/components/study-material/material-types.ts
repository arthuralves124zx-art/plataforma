import type {
  Provenance,
  StudyConcept,
  StudyExamPoint,
  StudyFlashcard,
  StudyFormula,
  StudyMindMap,
  StudyReview,
  StudySummary,
  TimeRef,
} from "@/lib/ai/material-schema";

export type {
  MindMapCrossLink,
  MindMapNode,
  Provenance,
  ReviewItem,
  StudyConcept,
  StudyExamPoint,
  StudyFlashcard,
  StudyFormula,
  StudyMindMap,
  StudyReview,
  StudySummary,
  SummaryTopic,
  TimeRef,
} from "@/lib/ai/material-schema";

export type TranscriptSegmentView = {
  id?: string;
  seq: number;
  startSec: number;
  endSec: number;
  text: string;
  isFinal?: boolean;
};

export type MaterialMetaView = {
  pipelineVersion: string;
  transcriptHash: string;
  transcriptChars: number;
  segmentCount: number;
  analyzedChunks: number;
  coverage: { start: number; end: number }[];
  warnings: string[];
  generatedAt: string;
};

export type StudyMaterialView = {
  id: string;
  lessonId: string;
  transcriptId: string | null;
  model: string;
  status: string;
  pipelineVersion: string;
  transcriptHash: string | null;
  generatedById: string | null;
  lastError: string | null;
  updatedAt: string | Date;
  summary: StudySummary | null;
  concepts: StudyConcept[] | null;
  formulas: StudyFormula[] | null;
  examPoints: StudyExamPoint[] | null;
  mindMap: StudyMindMap | null;
  review: StudyReview | null;
  flashcards: StudyFlashcard[] | null;
  meta: MaterialMetaView | null;
};

export type MaterialResponse = {
  status: string;
  stale?: boolean;
  material: StudyMaterialView | null;
};

export type TranscriptBundleResponse = {
  status: string;
  stale?: boolean;
  segments: TranscriptSegmentView[] | null;
  material: StudyMaterialView | null;
};

export const PROVENANCE_LABEL: Record<Provenance, string> = {
  lesson: "Da aula",
  ai_complement: "Complemento da IA",
  exam_complement: "Complemento para provas",
};

export const EXAM_CATEGORY_LABEL: Record<string, string> = {
  definicao: "Definição",
  formula: "Fórmula",
  regra: "Regra",
  classificacao: "Classificação",
  diferenca: "Diferença",
  excecao: "Exceção",
  erro_comum: "Erro comum",
  enfase: "Ênfase do professor",
  relacao: "Relação",
  outro: "Revisão",
};

export const EMPHASIS_LABEL: Record<string, string> = {
  alta: "Alta prioridade",
  media: "Média prioridade",
  baixa: "Baixa prioridade",
};

export type TimeRefLike = TimeRef | null;
