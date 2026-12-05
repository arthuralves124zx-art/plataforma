import { z } from "zod";

export const difficultySchema = z.enum(["facil", "medio", "dificil"]);

export const generatedAlternativeSchema = z.object({
  key: z.enum(["A", "B", "C", "D", "E"]),
  text: z.string().trim().min(1).max(5_000),
});

export const generatedQuestionSchema = z.object({
  statement: z.string().trim().min(30).max(20_000),
  alternatives: z.array(generatedAlternativeSchema).length(5),
  correctOption: z.enum(["A", "B", "C", "D", "E"]),
  explanation: z.string().trim().min(20).max(20_000),
  // Passo a passo agora é opcional e gerado sob demanda.
  reasoning: z
    .string()
    .trim()
    .max(20_000)
    .optional()
    .transform((value) => value ?? ""),
  topic: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) => value || "Assunto relacionado"),
});

export const generatedPayloadSchema = z.object({
  questions: z.array(generatedQuestionSchema).min(1).max(10),
});

export const generateActivityRequestSchema = z.object({
  subjectId: z.string().min(1),
  topicId: z.string().min(1).nullable().optional(),
  difficulty: difficultySchema,
  count: z.coerce.number().int().min(1).max(10),
});

export const answerActivityRequestSchema = z.object({
  position: z.coerce.number().int().min(1).max(100),
  selectedOption: z.enum(["A", "B", "C", "D", "E"]),
});

export const reasoningRequestSchema = z.object({
  position: z.coerce.number().int().min(1).max(100),
});

export const reasoningPayloadSchema = z.object({
  reasoning: z.string().trim().min(20).max(20_000),
});

/**
 * Questões geradas a partir do conteúdo de uma aula concluída. Além dos campos
 * da atividade avulsa, carregam assunto/subassunto e dificuldade próprios.
 */
export const lessonQuestionSchema = z.object({
  statement: z.string().trim().min(30).max(20_000),
  alternatives: z.array(generatedAlternativeSchema).length(5),
  correctOption: z.enum(["A", "B", "C", "D", "E"]),
  explanation: z.string().trim().min(20).max(20_000),
  resolution: z
    .string()
    .trim()
    .max(20_000)
    .optional()
    .transform((value) => value ?? ""),
  topic: z.string().trim().min(1).max(200),
  subtopic: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) => value ?? ""),
  difficulty: difficultySchema,
});

export const lessonPayloadSchema = z.object({
  questions: z.array(lessonQuestionSchema).min(1).max(10),
});

export const lessonPayloadJsonSchema = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      minItems: 1,
      maxItems: 10,
      items: {
        type: "object",
        properties: {
          statement: { type: "string" },
          alternatives: {
            type: "array",
            minItems: 5,
            maxItems: 5,
            items: {
              type: "object",
              properties: {
                key: { type: "string", enum: ["A", "B", "C", "D", "E"] },
                text: { type: "string" },
              },
              required: ["key", "text"],
            },
          },
          correctOption: { type: "string", enum: ["A", "B", "C", "D", "E"] },
          explanation: { type: "string" },
          resolution: { type: "string" },
          topic: { type: "string" },
          subtopic: { type: "string" },
          difficulty: { type: "string", enum: ["facil", "medio", "dificil"] },
        },
        required: ["statement", "alternatives", "correctOption", "explanation", "topic", "difficulty"],
      },
    },
  },
  required: ["questions"],
} satisfies Record<string, unknown>;

export const moduleReviewRequestSchema = z.object({
  moduleId: z.string().min(1),
  count: z.coerce.number().int().min(1).max(50),
});

export const moduleFillRequestSchema = z.object({
  moduleId: z.string().min(1),
  count: z.coerce.number().int().min(1).max(10),
});

/**
 * JSON Schema (subconjunto OpenAPI aceito pelo Gemini) equivalente ao Zod.
 * Enviado quando o provedor suporta saída estruturada; o Zod continua sendo a
 * fonte de verdade na entrada.
 */
export const generatedQuestionsJsonSchema = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      minItems: 1,
      maxItems: 10,
      items: {
        type: "object",
        properties: {
          statement: { type: "string" },
          alternatives: {
            type: "array",
            minItems: 5,
            maxItems: 5,
            items: {
              type: "object",
              properties: {
                key: { type: "string", enum: ["A", "B", "C", "D", "E"] },
                text: { type: "string" },
              },
              required: ["key", "text"],
            },
          },
          correctOption: { type: "string", enum: ["A", "B", "C", "D", "E"] },
          explanation: { type: "string" },
          topic: { type: "string" },
        },
        required: ["statement", "alternatives", "correctOption", "explanation"],
      },
    },
  },
  required: ["questions"],
} satisfies Record<string, unknown>;

export const reasoningJsonSchema = {
  type: "object",
  properties: {
    reasoning: { type: "string" },
  },
  required: ["reasoning"],
} satisfies Record<string, unknown>;

export type GeneratedAlternative = z.infer<typeof generatedAlternativeSchema>;
export type GeneratedQuestionPayload = z.infer<typeof generatedQuestionSchema>;
export type GeneratedPayloadParsed = z.infer<typeof generatedPayloadSchema>;
