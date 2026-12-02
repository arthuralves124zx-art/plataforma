import { z } from "zod";
import { emphasisSchema, examPointCategorySchema } from "@/lib/ai/material-schema";

/**
 * Formato devolvido pela IA ao consolidar os materiais de um módulo.
 *
 * A IA recebe uma lista numerada de aulas já processadas. Todo item pode (e
 * deve, quando existir) apontar `lessonIndex` e copiar o `startSec` real do
 * material daquela aula. O servidor valida cada referência antes de persistir,
 * por isso o schema aceita valores nulos/ausentes — nada é inventado aqui.
 */

const optionalSeconds = z.preprocess((value) => {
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
}, z.number().min(0).max(86_400).nullable());

const timeSchema = z
  .object({
    startSec: optionalSeconds.optional(),
    endSec: optionalSeconds.optional(),
  })
  .partial()
  .nullish();

const lessonIndexSchema = z.number().int().min(0).max(10_000).nullish();

const reviewItemSchema = z.union([
  z.string().trim().min(1).transform((text) => ({ text, lessonIndex: null, time: null })),
  z.object({
    text: z.string().trim().min(1),
    lessonIndex: lessonIndexSchema,
    time: timeSchema,
  }),
]);

const stringList = z.array(z.string().trim().min(1)).default([]).catch([]);

export interface AiModuleTopic {
  title: string;
  explanation: string;
  keyIdea?: string;
  lessonIndex?: number | null;
  time?: { startSec?: number | null; endSec?: number | null } | null;
  children: AiModuleTopic[];
}

export const aiModuleTopicSchema: z.ZodType<AiModuleTopic> = z.lazy(() =>
  z.object({
    title: z.string().trim().min(1),
    explanation: z.string().trim().min(1),
    keyIdea: z.string().trim().default("").catch(""),
    lessonIndex: lessonIndexSchema,
    time: timeSchema,
    children: z.array(aiModuleTopicSchema).default([]).catch([]),
  }),
);

export const aiModuleMaterialSchema = z.object({
  overview: z.string().trim().min(1),
  topics: z.array(aiModuleTopicSchema).default([]).catch([]),
  concepts: z
    .array(
      z.object({
        term: z.string().trim().min(1),
        definition: z.string().trim().min(1),
        explanation: z.string().trim().default("").catch(""),
        characteristics: stringList,
        classifications: stringList,
        examples: z.array(z.string().trim().min(1)).default([]).catch([]),
        relations: z.array(z.string().trim().min(1)).default([]).catch([]),
        lessonIndex: lessonIndexSchema,
        time: timeSchema,
      }),
    )
    .default([])
    .catch([]),
  formulas: z
    .array(
      z.object({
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
        lessonIndex: lessonIndexSchema,
        time: timeSchema,
      }),
    )
    .default([])
    .catch([]),
  examPoints: z
    .array(
      z.object({
        text: z.string().trim().min(1),
        category: examPointCategorySchema.default("outro").catch("outro"),
        emphasis: emphasisSchema.default("media").catch("media"),
        lessonIndex: lessonIndexSchema,
        time: timeSchema,
      }),
    )
    .default([])
    .catch([]),
  review: z.object({
    keyPoints: z.array(reviewItemSchema).default([]).catch([]),
    mustKnowConcepts: z.array(reviewItemSchema).default([]).catch([]),
    essentialFormulas: z.array(reviewItemSchema).default([]).catch([]),
    relations: z.array(reviewItemSchema).default([]).catch([]),
    finalSynthesis: z.string().trim().default("").catch(""),
  }),
  warnings: z.array(z.string().trim().min(1)).default([]).catch([]),
});

export type AiModuleMaterial = z.infer<typeof aiModuleMaterialSchema>;
