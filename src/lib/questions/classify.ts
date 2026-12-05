import { z } from "zod";
import { generateGeminiJson } from "@/lib/ai/gemini";
import { prisma } from "@/lib/db";
import type { QuestionAlternative } from "./types";

export type TaxonomySubject = {
  id: string;
  name: string;
  slug: string;
  topics: Array<{
    id: string;
    name: string;
    slug: string;
    children: Array<{ id: string; name: string; slug: string }>;
  }>;
};

export type ClassificationResult =
  | {
      ok: true;
      subjectId: string;
      topicId: string | null;
      difficulty: "facil" | "medio" | "dificil";
      confidence: number;
      reason: string | null;
    }
  | { ok: false; reason: string };

const classificationSchema = z.object({
  subject: z.string().min(1),
  topic: z.string().nullable(),
  subtopic: z.string().nullable(),
  difficulty: z.enum(["facil", "medio", "dificil"]),
  confidence: z.number().min(0).max(1),
  reason: z.string().max(300).optional().nullable(),
});

export async function loadQuestionTaxonomy(): Promise<TaxonomySubject[]> {
  const subjects = await prisma.subject.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: {
      questionTopics: {
        where: { parentId: null },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        include: {
          children: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }] },
        },
      },
    },
  });

  return subjects.map((subject) => ({
    id: subject.id,
    name: subject.name,
    slug: subject.slug,
    topics: subject.questionTopics.map((topic) => ({
      id: topic.id,
      name: topic.name,
      slug: topic.slug,
      children: topic.children.map((child) => ({ id: child.id, name: child.name, slug: child.slug })),
    })),
  }));
}

function taxonomyPrompt(taxonomy: TaxonomySubject[]): string {
  return taxonomy
    .map((subject) => {
      const topics = subject.topics
        .map((topic) => {
          const children = topic.children.map((child) => `${child.slug}=${child.name}`).join("; ");
          return `  - ${topic.slug}=${topic.name}${children ? ` > ${children}` : ""}`;
        })
        .join("\n");
      return `${subject.slug}=${subject.name}\n${topics}`;
    })
    .join("\n");
}

/** Classificação conservadora: valida os slugs contra a taxonomia real do banco. */
export async function classifyQuestion(
  input: { statement: string; alternatives: QuestionAlternative[] },
  taxonomy: TaxonomySubject[],
): Promise<ClassificationResult> {
  const prompt = [
    "Você classifica questões de vestibulares brasileiros dentro de uma taxonomia fixa.",
    "Regras:",
    "- Responda SOMENTE com JSON válido.",
    "- Use exatamente os slugs fornecidos; nunca invente matéria, assunto ou subassunto.",
    "- `topic` e `subtopic` devem ser null quando não houver certeza.",
    "- `confidence` entre 0 e 1. Abaixo de 0.6 a questão será revisada por um humano.",
    "- Não altere nem reescreva o enunciado ou as alternativas.",
    "",
    "TAXONOMIA (slug=nome; assuntos e subassuntos):",
    taxonomyPrompt(taxonomy),
    "",
    "FORMATO: {\"subject\":\"slug\",\"topic\":\"slug ou null\",\"subtopic\":\"slug ou null\",\"difficulty\":\"facil|medio|dificil\",\"confidence\":0.0,\"reason\":\"curto\"}",
    "",
    "QUESTÃO:",
    input.statement.slice(0, 6000),
    "",
    "ALTERNATIVAS:",
    ...input.alternatives.map((alternative) => `${alternative.key}) ${alternative.text.slice(0, 1200)}`),
  ].join("\n");

  let parsed: z.infer<typeof classificationSchema>;
  try {
    parsed = await generateGeminiJson({
      prompt,
      schema: classificationSchema,
      label: "question-classification",
      temperature: 0.1,
      maxOutputTokens: 512,
    });
  } catch (error) {
    return { ok: false, reason: `Classificação automática indisponível: ${error instanceof Error ? error.message.slice(0, 180) : "erro"}` };
  }

  if (parsed.confidence < 0.6) {
    return { ok: false, reason: `Classificação com baixa confiança (${parsed.confidence.toFixed(2)}); revisar manualmente` };
  }

  const subject = taxonomy.find((item) => item.slug === parsed.subject);
  if (!subject) return { ok: false, reason: "IA sugeriu matéria fora da taxonomia; revisar manualmente" };

  const topic = parsed.topic ? subject.topics.find((item) => item.slug === parsed.topic) : null;
  if (parsed.topic && !topic) return { ok: false, reason: "IA sugeriu assunto fora da taxonomia; revisar manualmente" };

  const subtopic = topic && parsed.subtopic ? topic.children.find((item) => item.slug === parsed.subtopic) : null;
  if (parsed.subtopic && topic && !subtopic) {
    return { ok: false, reason: "IA sugeriu subassunto fora da taxonomia; revisar manualmente" };
  }

  return {
    ok: true,
    subjectId: subject.id,
    topicId: subtopic?.id ?? topic?.id ?? null,
    difficulty: parsed.difficulty,
    confidence: parsed.confidence,
    reason: parsed.reason ?? null,
  };
}
