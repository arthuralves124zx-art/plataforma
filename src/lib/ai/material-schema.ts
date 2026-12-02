import { z } from "zod";

/**
 * Contratos do material de estudo didático (v2).
 *
 * Separação de origem do conteúdo:
 * - `lesson`: o professor efetivamente ensinou/apresentou na videoaula.
 * - `ai_complement`: complementação didática da IA para facilitar a compreensão.
 * - `exam_complement`: conhecimento relacionado, útil para revisão/prova, que
 *   não foi necessariamente apresentado na aula.
 *
 * Timestamps nunca são inventados: o pipeline valida cada `startSec/endSec`
 * contra os segmentos reais da transcrição e preenche `sourceSegmentIds`.
 */

export const MATERIAL_PIPELINE_VERSION = "2.0.0";

export const provenanceSchema = z.enum(["lesson", "ai_complement", "exam_complement"]);
export type Provenance = z.infer<typeof provenanceSchema>;

export const examPointCategorySchema = z.enum([
  "definicao",
  "formula",
  "regra",
  "classificacao",
  "diferenca",
  "excecao",
  "erro_comum",
  "enfase",
  "relacao",
  "outro",
]);

export const emphasisSchema = z.enum(["alta", "media", "baixa"]);

const seconds = z.preprocess(
  (value) => {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (!trimmed) return null;
      if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
      const clock = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
      if (clock) {
        const first = Number(clock[1]);
        const second = Number(clock[2]);
        const third = clock[3] === undefined ? null : Number(clock[3]);
        return third === null ? first * 60 + second : first * 3600 + second * 60 + third;
      }
    }
    return null;
  },
  z.number().min(0).max(86_400).nullable(),
);

const timeInputSchema = z
  .object({
    startSec: seconds.optional(),
    endSec: seconds.optional(),
  })
  .partial()
  .nullish();

const stringList = z.array(z.string().trim().min(1)).default([]).catch([]);

const exampleInputSchema = z.union([
  z.string().trim().min(1).transform((description) => ({ description, provenance: "lesson" as Provenance, time: null })),
  z.object({
    description: z.string().trim().min(1),
    provenance: provenanceSchema.optional(),
    time: timeInputSchema,
  }),
]);

const relationInputSchema = z.union([
  z.string().trim().min(1).transform((text) => ({ term: text, description: "", time: null })),
  z.object({
    term: z.string().trim().min(1),
    description: z.string().trim().default(""),
    time: timeInputSchema,
  }),
]);

export interface SummaryTopicInput {
  title: string;
  explanation: string;
  keyIdea?: string;
  characteristics: string[];
  classifications: string[];
  rules: string[];
  examples: { description: string; provenance?: Provenance; time?: { startSec?: number | null; endSec?: number | null } | null }[];
  applications: string[];
  relations: { term: string; description: string; time?: { startSec?: number | null; endSec?: number | null } | null }[];
  time?: { startSec?: number | null; endSec?: number | null } | null;
  provenance?: Provenance;
  children: SummaryTopicInput[];
}

export const summaryTopicInputSchema: z.ZodType<SummaryTopicInput> = z.lazy(() =>
  z.object({
    title: z.string().trim().min(1),
    explanation: z.string().trim().min(1),
    keyIdea: z.string().trim().default("").catch(""),
    characteristics: stringList,
    classifications: stringList,
    rules: stringList,
    examples: z.array(exampleInputSchema).default([]).catch([]),
    applications: stringList,
    relations: z.array(relationInputSchema).default([]).catch([]),
    time: timeInputSchema,
    provenance: provenanceSchema.optional(),
    children: z.array(summaryTopicInputSchema).default([]).catch([]),
  }),
);

export const summaryInputSchema = z.object({
  overview: z.string().trim().min(1),
  topics: z.array(summaryTopicInputSchema).min(1),
});

export const conceptInputSchema = z.object({
  term: z.string().trim().min(1),
  definition: z.string().trim().min(1),
  explanation: z.string().trim().default("").catch(""),
  characteristics: stringList,
  classifications: stringList,
  examples: z.array(exampleInputSchema).default([]).catch([]),
  relations: z.array(relationInputSchema).default([]).catch([]),
  complement: z.string().trim().default("").catch(""),
  examComplement: z.string().trim().default("").catch(""),
  time: timeInputSchema,
  provenance: provenanceSchema.optional(),
});

export const formulaInputSchema = z.object({
  name: z.string().trim().min(1),
  expression: z.string().trim().min(1),
  variables: z
    .array(
      z.object({
        symbol: z.string().trim().min(1),
        meaning: z.string().trim().min(1),
        unit: z.string().trim().default("").catch(""),
      }),
    )
    .default([])
    .catch([]),
  whenToUse: z.string().trim().default("").catch(""),
  unitNotes: z.string().trim().default("").catch(""),
  lessonExample: z.string().trim().default("").catch(""),
  interpretation: z.string().trim().default("").catch(""),
  derivation: stringList,
  complement: z.string().trim().default("").catch(""),
  examComplement: z.string().trim().default("").catch(""),
  time: timeInputSchema,
  provenance: provenanceSchema.optional(),
});

export const examPointInputSchema = z.object({
  text: z.string().trim().min(1),
  category: examPointCategorySchema.default("outro").catch("outro"),
  emphasis: emphasisSchema.default("media").catch("media"),
  time: timeInputSchema,
  provenance: provenanceSchema.optional(),
});

const reviewItemInputSchema = z.union([
  z.string().trim().min(1).transform((text) => ({ text, time: null })),
  z.object({
    text: z.string().trim().min(1),
    time: timeInputSchema,
  }),
]);

export const reviewInputSchema = z.object({
  keyPoints: z.array(reviewItemInputSchema).default([]).catch([]),
  mustKnowConcepts: z.array(reviewItemInputSchema).default([]).catch([]),
  essentialFormulas: z.array(reviewItemInputSchema).default([]).catch([]),
  relations: z.array(reviewItemInputSchema).default([]).catch([]),
  finalSynthesis: z.string().trim().default("").catch(""),
});

export const flashcardInputSchema = z.object({
  front: z.string().trim().min(1),
  back: z.string().trim().min(1),
  hint: z.string().trim().default("").catch(""),
  tags: stringList,
  time: timeInputSchema,
  provenance: provenanceSchema.optional(),
});

/** Estrutura devolvida pela etapa de produção da IA (sem ids nem IDs de segmento). */
export const aiMaterialSchema = z.object({
  summary: summaryInputSchema,
  concepts: z.array(conceptInputSchema).default([]).catch([]),
  formulas: z.array(formulaInputSchema).default([]).catch([]),
  examPoints: z.array(examPointInputSchema).default([]).catch([]),
  review: reviewInputSchema,
  flashcards: z.array(flashcardInputSchema).default([]).catch([]),
  warnings: z.array(z.string().trim().min(1)).default([]).catch([]),
});

export type AiMaterial = z.infer<typeof aiMaterialSchema>;

/** Análise intermediária: mapa de assuntos e evidências com tempos reais. */
export const analysisTopicSchema = z.object({
  title: z.string().trim().min(1),
  summary: z.string().trim().default("").catch(""),
  startSec: seconds.optional(),
  endSec: seconds.optional(),
  subtopics: z
    .array(
      z.object({
        title: z.string().trim().min(1),
        summary: z.string().trim().default("").catch(""),
        startSec: seconds.optional(),
        endSec: seconds.optional(),
      }),
    )
    .default([])
    .catch([]),
  definitions: z
    .array(
      z.object({
        term: z.string().trim().min(1),
        definition: z.string().trim().default("").catch(""),
        startSec: seconds.optional(),
        endSec: seconds.optional(),
      }),
    )
    .default([])
    .catch([]),
  examples: z
    .array(
      z.object({
        description: z.string().trim().min(1),
        startSec: seconds.optional(),
        endSec: seconds.optional(),
      }),
    )
    .default([])
    .catch([]),
  formulas: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        expression: z.string().trim().min(1),
        startSec: seconds.optional(),
        endSec: seconds.optional(),
      }),
    )
    .default([])
    .catch([]),
  emphasis: z
    .array(
      z.object({
        note: z.string().trim().min(1),
        startSec: seconds.optional(),
        endSec: seconds.optional(),
      }),
    )
    .default([])
    .catch([]),
});

export const analysisSchema = z.object({
  subject: z.string().trim().default("").catch(""),
  overview: z.string().trim().default("").catch(""),
  topics: z.array(analysisTopicSchema).default([]).catch([]),
  warnings: z.array(z.string().trim().min(1)).default([]).catch([]),
});

export type LessonAnalysis = z.infer<typeof analysisSchema>;
export type AnalysisTopic = z.infer<typeof analysisTopicSchema>;

// ── Estruturas persistidas (com ids e referências temporais resolvidas) ──────

export type TimeRef = {
  startSec: number;
  endSec: number | null;
  sourceSegmentIds: string[];
  approximate: boolean;
};

/** Aula de origem de um item consolidado da Central de Estudos. */
export type StudySourceRef = {
  lessonId: string;
  lessonTitle: string;
};

export type StudyExample = {
  description: string;
  provenance: Provenance;
  time: TimeRef | null;
};

export type StudyRelation = {
  term: string;
  description: string;
  time: TimeRef | null;
};

export type SummaryTopic = {
  id: string;
  title: string;
  explanation: string;
  keyIdea: string;
  characteristics: string[];
  classifications: string[];
  rules: string[];
  examples: StudyExample[];
  applications: string[];
  relations: StudyRelation[];
  time: TimeRef | null;
  provenance: Provenance;
  source?: StudySourceRef | null;
  children: SummaryTopic[];
};

export type StudySummary = {
  overview: string;
  topics: SummaryTopic[];
};

export type StudyConcept = {
  id: string;
  term: string;
  definition: string;
  explanation: string;
  characteristics: string[];
  classifications: string[];
  examples: StudyExample[];
  relations: StudyRelation[];
  complement: string;
  examComplement: string;
  time: TimeRef | null;
  provenance: Provenance;
  source?: StudySourceRef | null;
};

export type StudyFormula = {
  id: string;
  name: string;
  expression: string;
  variables: { symbol: string; meaning: string; unit: string }[];
  whenToUse: string;
  unitNotes: string;
  lessonExample: string;
  interpretation: string;
  derivation: string[];
  complement: string;
  examComplement: string;
  time: TimeRef | null;
  provenance: Provenance;
  source?: StudySourceRef | null;
};

export type StudyExamPoint = {
  id: string;
  text: string;
  category: z.infer<typeof examPointCategorySchema>;
  emphasis: z.infer<typeof emphasisSchema>;
  time: TimeRef | null;
  provenance: Provenance;
  source?: StudySourceRef | null;
};

export type ReviewItem = {
  id: string;
  text: string;
  time: TimeRef | null;
  source?: StudySourceRef | null;
};

export type StudyReview = {
  keyPoints: ReviewItem[];
  mustKnowConcepts: ReviewItem[];
  essentialFormulas: ReviewItem[];
  relations: ReviewItem[];
  finalSynthesis: string;
};

export type StudyFlashcard = {
  id: string;
  front: string;
  back: string;
  hint: string;
  tags: string[];
  time: TimeRef | null;
  provenance: Provenance;
  source?: StudySourceRef | null;
};

export type MindMapReference = {
  type: "topic" | "concept" | "formula";
  id: string;
};

export type MindMapNode = {
  id: string;
  label: string;
  detail: string;
  kind: "root" | "topic" | "concept" | "formula" | "detail";
  ref: MindMapReference | null;
  time: TimeRef | null;
  source?: StudySourceRef | null;
  children: MindMapNode[];
};

export type MindMapCrossLink = {
  from: string;
  to: string;
  label: string;
};

export type StudyMindMap = {
  root: MindMapNode;
  crossLinks: MindMapCrossLink[];
};

export type MaterialMeta = {
  pipelineVersion: string;
  transcriptHash: string;
  transcriptChars: number;
  segmentCount: number;
  analyzedChunks: number;
  coverage: { start: number; end: number }[];
  warnings: string[];
  generatedAt: string;
};

export type StudyMaterial = {
  summary: StudySummary;
  concepts: StudyConcept[];
  formulas: StudyFormula[];
  examPoints: StudyExamPoint[];
  mindMap: StudyMindMap;
  review: StudyReview;
  flashcards: StudyFlashcard[];
};

export type StoredMaterial = StudyMaterial & { meta: MaterialMeta };

export type MaterialContext = {
  lessonTitle: string;
  lessonDurationSec: number | null;
  transcriptId: string;
  transcriptText: string;
  segments: {
    id: string;
    seq: number;
    startSec: number;
    endSec: number;
    text: string;
  }[];
};

/** Chave estável para deduplicação e ligação de referências. */
export function normalizeKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function slugId(prefix: string, value: string, index = 0): string {
  const base = normalizeKey(value).replace(/\s+/g, "-").slice(0, 48) || "item";
  return `${prefix}-${base}-${index}`;
}

export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
