import { env } from "@/lib/env";
import { toLatex } from "@/lib/math/latex";
import { generateGeminiJson } from "@/lib/ai/gemini";
import { buildMindMap } from "@/lib/ai/mind-map";
import {
  normalizeKey,
  slugId,
  type MindMapNode,
  type StudyConcept,
  type StudyExamPoint,
  type StudyExample,
  type StudyFormula,
  type StudyMindMap,
  type StudyRelation,
  type StudyReview,
  type StudySourceRef,
  type StudySummary,
  type SummaryTopic,
  type TimeRef,
} from "@/lib/ai/material-schema";
import { aiModuleMaterialSchema, type AiModuleMaterial, type AiModuleTopic } from "./schema";
import { matchTimeRef, sourceHashFor, type ModuleSources, type ProcessedLesson } from "./sources";
import {
  MODULE_MATERIAL_PIPELINE_VERSION,
  type ModuleMaterialMeta,
  type ModuleMaterialSections,
  type StoredModuleMaterial,
} from "./types";

/**
 * Consolidação didática do módulo.
 *
 * Entrada: materiais já gerados por aula (resumos, conceitos, fórmulas,
 * pontos de prova e revisão). Saída: uma apostila geral organizada por
 * assuntos, com origem e timestamps preservados. A IA não recebe transcrição
 * nova e não deve inventar referências temporais.
 */

const MAX_INPUT_CHARS = 72_000;
const MAX_LESSONS_IN_PROMPT = 40;

function clip(value: string, max: number): string {
  const text = value.trim();
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

function compactTime(time: TimeRef | null | undefined): { startSec: number; endSec: number | null } | null {
  if (!time) return null;
  return { startSec: time.startSec, endSec: time.endSec ?? null };
}

function compactTopics(topics: SummaryTopic[], depth = 0): unknown[] {
  return topics.slice(0, depth === 0 ? 14 : 6).map((topic) => ({
    title: topic.title,
    explanation: clip(topic.explanation, depth === 0 ? 520 : 320),
    keyIdea: clip(topic.keyIdea, 220),
    time: compactTime(topic.time),
    children: compactTopics(topic.children, depth + 1),
  }));
}

function buildPrompt(input: { moduleName: string; subjectName: string; lessons: ProcessedLesson[]; truncated: number }): string {
  const lessonPayload = input.lessons.map((item, index) => ({
    lessonIndex: index,
    lessonTitle: item.lesson.title,
    legacy: item.legacy,
    summary: {
      overview: clip(item.material.summary?.overview ?? "", 500),
      topics: compactTopics(item.material.summary?.topics ?? []),
    },
    concepts: (item.material.concepts ?? []).slice(0, 16).map((concept) => ({
      term: concept.term,
      definition: clip(concept.definition, 360),
      explanation: clip(concept.explanation, 320),
      characteristics: concept.characteristics.slice(0, 5).map((value) => clip(value, 180)),
      time: compactTime(concept.time),
    })),
    formulas: (item.material.formulas ?? []).slice(0, 14).map((formula) => ({
      name: formula.name,
      expression: formula.expression,
      variables: formula.variables.slice(0, 8),
      whenToUse: clip(formula.whenToUse, 280),
      unitNotes: clip(formula.unitNotes, 220),
      lessonExample: clip(formula.lessonExample, 260),
      interpretation: clip(formula.interpretation, 240),
      time: compactTime(formula.time),
    })),
    examPoints: (item.material.examPoints ?? []).slice(0, 16).map((point) => ({
      text: clip(point.text, 280),
      category: point.category,
      emphasis: point.emphasis,
      time: compactTime(point.time),
    })),
    review: {
      keyPoints: (item.material.review?.keyPoints ?? []).slice(0, 8).map((item) => clip(item.text, 220)),
      mustKnowConcepts: (item.material.review?.mustKnowConcepts ?? []).slice(0, 8).map((item) => clip(item.text, 220)),
      essentialFormulas: (item.material.review?.essentialFormulas ?? []).slice(0, 8).map((item) => clip(item.text, 220)),
    },
  }));

  const materialJson = JSON.stringify({ lessons: lessonPayload });

  return [
    "Você é um professor-editor brasileiro especialista em organizar material didático para o ENEM e vestibulares.",
    "TAREFA: consolidar os materiais de várias videoaulas em UMA apostila geral do módulo, organizada por assuntos.",
    "",
    `MÓDULO: ${input.moduleName}`,
    `DISCIPLINA: ${input.subjectName}`,
    input.truncated > 0
      ? `ATENÇÃO: por limite de tamanho, ${input.truncated} aula(s) processada(s) não foram incluídas no prompt. Registre isso em warnings.`
      : "",
    "",
    "O que fazer:",
    "1. Agrupe conteúdos relacionados, elimine redundâncias e organize em sequência lógica (do fundamento para o aprofundamento).",
    "2. Crie tópicos e subtópicos; cada tópico deve explicar o assunto de forma didática, preservando exemplos importantes citados nas aulas.",
    "3. Relacione os assuntos e explique pré-requisitos quando um conceito depender de outro.",
    "4. Una conceitos e fórmulas repetidos, preservando aprofundamentos relevantes e a origem.",
    "5. Produza pontos importantes para revisão (sem afirmar que 'vai cair na prova') e uma revisão compacta do módulo.",
    "",
    "NOTAÇÃO MATEMÁTICA (OBRIGATÓRIA):",
    "- Toda expressão matemática em qualquer campo de texto deve estar em LaTeX inline: $...$.",
    "- Equações isoladas ou desenvolvimentos maiores usam $$...$$ em uma linha própria.",
    "- Use \\frac{a}{b} para frações (nunca A/B), \\sqrt{x}, x^{2}, x_{1}, \\sum_{i=1}^{n}, \\int, \\lim_{x\\to 0}, \\vec{v}, \\Delta, \\pi etc.",
    "- Não use símbolos Unicode soltos (×, ÷, √, ², π) nem barras de fração em texto matemático.",
    "- O campo formulas[].expression deve conter SOMENTE LaTeX, sem $ nem $$.",
    "- No JSON, escape as barras invertidas: \\\\frac no JSON vira \\frac na fórmula.",
    "",
    "REGRAS DE FIDELIDADE (obrigatórias):",
    "- Use SOMENTE o conteúdo dos materiais fornecidos. Não invente fatos, fórmulas, exemplos, nomes ou horários.",
    "- Cada tópico, conceito, fórmula e ponto de prova deve trazer `lessonIndex` da aula de origem quando possível.",
    "- `time.startSec` deve ser COPIADO de um `time.startSec` existente no material daquela aula. Se não houver, use null.",
    "- Nunca invente um timestamp e nunca atribua ao professor algo que não está no material.",
    "- Se o material de uma aula for antigo/sem timestamps, não invente tempos para ela.",
    "- Escreva em português do Brasil, com linguagem clara e objetiva.",
    "- Responda APENAS com um objeto JSON válido, sem markdown e sem texto fora do JSON.",
    "",
    "FORMATO EXATO DO JSON:",
    "{",
    '  "overview": "síntese do módulo em 2 a 4 frases",',
    '  "topics": [{"title": "assunto", "explanation": "explicação didática", "keyIdea": "ideia central", "lessonIndex": 0, "time": {"startSec": 123, "endSec": null}, "children": [ ...mesma estrutura... ]}],',
    '  "concepts": [{"term": "conceito", "definition": "definição", "explanation": "explicação didática", "characteristics": ["..."], "classifications": ["..."], "examples": ["exemplo"], "relations": ["relação com outro assunto"], "lessonIndex": 0, "time": {"startSec": 123}}],',
    '  "formulas": [{"name": "nome", "expression": "LaTeX sem $", "variables": [{"symbol": "v", "meaning": "velocidade", "unit": "m/s"}], "whenToUse": "...", "unitNotes": "...", "lessonExample": "...", "interpretation": "...", "lessonIndex": 0, "time": {"startSec": 123}}],',
    '  "examPoints": [{"text": "...", "category": "definicao|formula|regra|classificacao|diferenca|excecao|erro_comum|enfase|relacao|outro", "emphasis": "alta|media|baixa", "lessonIndex": 0, "time": {"startSec": 123}}],',
    '  "review": {"keyPoints": [{"text": "...", "lessonIndex": 0, "time": {"startSec": 123}}], "mustKnowConcepts": [ ... ], "essentialFormulas": [ ... ], "relations": [ ... ], "finalSynthesis": "síntese final"},',
    '  "warnings": ["lacunas ou limitações da consolidação"]',
    "}",
    "",
    "MATERIAIS DAS AULAS (JSON; lessonIndex é a referência de origem):",
    materialJson,
  ]
    .filter(Boolean)
    .join("\n");
}

function pickLesson(lessons: ProcessedLesson[], index: number | null | undefined): ProcessedLesson | null {
  if (index === null || index === undefined || !Number.isInteger(index)) return null;
  return lessons[index] ?? null;
}

function sourceOf(lesson: ProcessedLesson | null): StudySourceRef | null {
  return lesson ? { lessonId: lesson.lesson.id, lessonTitle: lesson.lesson.title } : null;
}

function resolveTime(lesson: ProcessedLesson | null, raw: { startSec?: number | null; endSec?: number | null } | null | undefined): TimeRef | null {
  if (!lesson || !raw) return null;
  return matchTimeRef(lesson, raw.startSec ?? null);
}

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const value = key(item);
    if (!value || seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

function mapTopics(
  topics: AiModuleTopic[],
  lessons: ProcessedLesson[],
  counter: { value: number },
): SummaryTopic[] {
  return topics.slice(0, 24).map((topic) => {
    const lesson = pickLesson(lessons, topic.lessonIndex);
    const id = slugId("mod-topico", topic.title, counter.value++);
    return {
      id,
      title: topic.title,
      explanation: topic.explanation,
      keyIdea: topic.keyIdea ?? "",
      characteristics: [],
      classifications: [],
      rules: [],
      examples: [],
      applications: [],
      relations: [],
      time: resolveTime(lesson, topic.time),
      provenance: "lesson",
      source: sourceOf(lesson),
      children: mapTopics(topic.children ?? [], lessons, counter).slice(0, 10),
    } satisfies SummaryTopic;
  });
}

function fallbackTopics(sources: ModuleSources, counter: { value: number }): SummaryTopic[] {
  const topics: SummaryTopic[] = [];
  for (const processed of sources.processed) {
    for (const topic of processed.material.summary?.topics ?? []) {
      topics.push({
        ...topic,
        id: slugId("mod-topico-legado", topic.title, counter.value++),
        source: { lessonId: processed.lesson.id, lessonTitle: processed.lesson.title },
        children: topic.children.map((child, index) => ({
          ...child,
          id: slugId("mod-subtopico-legado", child.title, counter.value + index),
          source: { lessonId: processed.lesson.id, lessonTitle: processed.lesson.title },
        })),
      });
      if (topics.length >= 16) break;
    }
    if (topics.length >= 16) break;
  }
  return topics;
}

function mapConcepts(ai: AiModuleMaterial, lessons: ProcessedLesson[]): StudyConcept[] {
  const mapped = ai.concepts.map((concept, index) => {
    const lesson = pickLesson(lessons, concept.lessonIndex);
    const time = resolveTime(lesson, concept.time);
    return {
      id: slugId("mod-conceito", concept.term, index),
      term: concept.term,
      definition: concept.definition,
      explanation: concept.explanation,
      characteristics: concept.characteristics,
      classifications: concept.classifications,
      examples: concept.examples.map<StudyExample>((description) => ({
        description,
        provenance: "lesson",
        time,
      })),
      relations: concept.relations.map<StudyRelation>((term) => ({
        term,
        description: "",
        time: null,
      })),
      complement: "",
      examComplement: "",
      time,
      provenance: "lesson" as const,
      source: sourceOf(lesson),
    } satisfies StudyConcept;
  });
  return uniqueBy(mapped, (concept) => normalizeKey(concept.term));
}

function mapFormulas(ai: AiModuleMaterial, lessons: ProcessedLesson[]): StudyFormula[] {
  const mapped = ai.formulas.map((formula, index) => {
    const lesson = pickLesson(lessons, formula.lessonIndex);
    const time = resolveTime(lesson, formula.time);
    return {
      id: slugId("mod-formula", formula.name, index),
      name: formula.name,
      expression: toLatex(formula.expression),
      variables: formula.variables.map((variable) => ({
        ...variable,
        symbol: toLatex(variable.symbol),
        unit: variable.unit ? toLatex(variable.unit) : "",
      })),
      whenToUse: formula.whenToUse,
      unitNotes: formula.unitNotes,
      lessonExample: formula.lessonExample,
      interpretation: formula.interpretation,
      derivation: [],
      complement: "",
      examComplement: "",
      time,
      provenance: "lesson" as const,
      source: sourceOf(lesson),
    } satisfies StudyFormula;
  });
  return uniqueBy(mapped, (formula) => normalizeKey(formula.expression) || normalizeKey(formula.name));
}

function mapExamPoints(ai: AiModuleMaterial, lessons: ProcessedLesson[]): StudyExamPoint[] {
  const mapped = ai.examPoints.map((point, index) => {
    const lesson = pickLesson(lessons, point.lessonIndex);
    return {
      id: slugId("mod-prova", point.text, index),
      text: point.text,
      category: point.category,
      emphasis: point.emphasis,
      time: resolveTime(lesson, point.time),
      provenance: "lesson" as const,
      source: sourceOf(lesson),
    } satisfies StudyExamPoint;
  });
  return uniqueBy(mapped, (point) => normalizeKey(point.text));
}

function mapReviewItems(
  items: { text: string; lessonIndex?: number | null; time?: { startSec?: number | null; endSec?: number | null } | null }[],
  lessons: ProcessedLesson[],
  prefix: string,
): StudyReview["keyPoints"] {
  return uniqueBy(
    items.map((item, index) => {
      const lesson = pickLesson(lessons, item.lessonIndex);
      return {
        id: slugId(prefix, item.text, index),
        text: item.text,
        time: resolveTime(lesson, item.time),
        source: sourceOf(lesson),
      };
    }),
    (item) => normalizeKey(item.text),
  );
}

function fallbackFromSources(sources: ModuleSources): Pick<ModuleMaterialSections, "concepts" | "formulas" | "examPoints" | "review"> {
  const concepts = uniqueBy(
    sources.processed.flatMap((item) =>
      (item.material.concepts ?? []).map((concept) => ({
        ...concept,
        source: { lessonId: item.lesson.id, lessonTitle: item.lesson.title },
      })),
    ),
    (concept) => normalizeKey(concept.term),
  );
  const formulas = uniqueBy(
    sources.processed.flatMap((item) =>
      (item.material.formulas ?? []).map((formula) => ({
        ...formula,
        source: { lessonId: item.lesson.id, lessonTitle: item.lesson.title },
      })),
    ),
    (formula) => normalizeKey(formula.expression) || normalizeKey(formula.name),
  );
  const examPoints = uniqueBy(
    sources.processed.flatMap((item) =>
      (item.material.examPoints ?? []).map((point) => ({
        ...point,
        source: { lessonId: item.lesson.id, lessonTitle: item.lesson.title },
      })),
    ),
    (point) => normalizeKey(point.text),
  );
  const reviewItems = (pick: (item: ProcessedLesson) => StudyReview["keyPoints"]) =>
    uniqueBy(
      sources.processed.flatMap((item) =>
        pick(item).map((entry) => ({
          ...entry,
          source: { lessonId: item.lesson.id, lessonTitle: item.lesson.title },
        })),
      ),
      (entry) => normalizeKey(entry.text),
    );
  return {
    concepts,
    formulas,
    examPoints,
    review: {
      keyPoints: reviewItems((item) => item.material.review?.keyPoints ?? []),
      mustKnowConcepts: reviewItems((item) => item.material.review?.mustKnowConcepts ?? []),
      essentialFormulas: reviewItems((item) => item.material.review?.essentialFormulas ?? []),
      relations: reviewItems((item) => item.material.review?.relations ?? []),
      finalSynthesis: sources.processed.map((item) => item.material.summary?.overview ?? "").filter(Boolean).join(" "),
    },
  };
}

/** Decora o mapa mental derivado com a aula/tempo de origem de cada nó. */
function decorateMindMap(
  mindMap: StudyMindMap,
  topics: SummaryTopic[],
  concepts: StudyConcept[],
  formulas: StudyFormula[],
): StudyMindMap {
  const sources = new Map<string, { source: StudySourceRef | null; time: TimeRef | null }>();
  const mapTopic = (topic: SummaryTopic) => {
    sources.set(`topic:${topic.id}`, { source: topic.source ?? null, time: topic.time });
    topic.children.forEach(mapTopic);
  };
  topics.forEach(mapTopic);
  for (const concept of concepts) sources.set(`concept:${concept.id}`, { source: concept.source ?? null, time: concept.time });
  for (const formula of formulas) sources.set(`formula:${formula.id}`, { source: formula.source ?? null, time: formula.time });

  const decorate = (node: MindMapNode, inherited: { source: StudySourceRef | null; time: TimeRef | null } | null): MindMapNode => {
    const own = node.ref ? sources.get(`${node.ref.type}:${node.ref.id}`) : null;
    const current = own ?? inherited;
    return {
      ...node,
      source: current?.source ?? null,
      time: node.time ?? current?.time ?? null,
      children: node.children.map((child) => decorate(child, current)),
    };
  };

  return { ...mindMap, root: decorate(mindMap.root, null) };
}

export type GenerateModuleMaterialResult = {
  material: StoredModuleMaterial;
  processedIds: string[];
};

export async function generateModuleMaterial(
  sources: ModuleSources,
  options: { model?: string } = {},
): Promise<GenerateModuleMaterialResult> {
  if (!sources.processed.length) {
    throw new Error("Este módulo ainda não possui aulas processadas para consolidar.");
  }

  const lessonsInPrompt = sources.processed.slice(0, MAX_LESSONS_IN_PROMPT);
  let truncated = sources.processed.length - lessonsInPrompt.length;

  let prompt = buildPrompt({
    moduleName: sources.module.name,
    subjectName: sources.module.subject.name,
    lessons: lessonsInPrompt,
    truncated,
  });

  // Se ainda estiver muito grande, reduz a quantidade de aulas e avisa.
  while (prompt.length > MAX_INPUT_CHARS && lessonsInPrompt.length > 1) {
    lessonsInPrompt.pop();
    truncated += 1;
    prompt = buildPrompt({
      moduleName: sources.module.name,
      subjectName: sources.module.subject.name,
      lessons: lessonsInPrompt,
      truncated,
    });
  }

  const ai = await generateGeminiJson({
    prompt,
    schema: aiModuleMaterialSchema,
    model: options.model ?? env.GEMINI_MODEL,
    temperature: 0.2,
    timeoutMs: 120_000,
    maxOutputTokens: 32_768,
    label: "module-material",
  });

  const counter = { value: 0 };
  const topics = ai.topics.length ? mapTopics(ai.topics, lessonsInPrompt, counter) : fallbackTopics(sources, counter);
  const fallback = fallbackFromSources(sources);
  const concepts = ai.concepts.length ? mapConcepts(ai, lessonsInPrompt) : fallback.concepts;
  const formulas = ai.formulas.length ? mapFormulas(ai, lessonsInPrompt) : fallback.formulas;
  const examPoints = ai.examPoints.length ? mapExamPoints(ai, lessonsInPrompt) : fallback.examPoints;
  const review: StudyReview = {
    keyPoints: ai.review.keyPoints.length
      ? mapReviewItems(ai.review.keyPoints, lessonsInPrompt, "mod-revisao")
      : fallback.review.keyPoints,
    mustKnowConcepts: ai.review.mustKnowConcepts.length
      ? mapReviewItems(ai.review.mustKnowConcepts, lessonsInPrompt, "mod-revisao-conceito")
      : fallback.review.mustKnowConcepts,
    essentialFormulas: ai.review.essentialFormulas.length
      ? mapReviewItems(ai.review.essentialFormulas, lessonsInPrompt, "mod-revisao-formula")
      : fallback.review.essentialFormulas,
    relations: ai.review.relations.length
      ? mapReviewItems(ai.review.relations, lessonsInPrompt, "mod-revisao-relacao")
      : fallback.review.relations,
    finalSynthesis: ai.review.finalSynthesis || fallback.review.finalSynthesis,
  };

  const summary: StudySummary = {
    overview: ai.overview || `Materiais consolidados do módulo ${sources.module.name}.`,
    topics,
  };

  const mindMap = decorateMindMap(
    buildMindMap({
      lessonTitle: sources.module.name,
      overview: summary.overview,
      topics,
      concepts,
      formulas,
    }),
    topics,
    concepts,
    formulas,
  );

  const warnings = [...sources.warnings, ...ai.warnings];
  if (truncated > 0) {
    warnings.push(`${truncated} aula(s) processada(s) não couberam na consolidação por limite de tamanho.`);
  }
  if (!ai.topics.length) warnings.push("A IA não devolveu tópicos; o resumo foi montado a partir dos materiais das aulas.");
  if (sources.missingLessons.length) {
    warnings.push("A consolidação está PARCIAL: existem aulas do módulo sem material processado.");
  }

  const meta: ModuleMaterialMeta = {
    pipelineVersion: MODULE_MATERIAL_PIPELINE_VERSION,
    sourceHash: sourceHashFor(sources.processed, sources.totalLessons, sources.module.id),
    completedLessons: sources.processed.length,
    totalLessons: sources.totalLessons,
    processedLessonIds: sources.processed.map((item) => item.lesson.id),
    missingLessonIds: sources.missingLessons.map((lesson) => lesson.id),
    coverage: sources.coverage,
    warnings,
    generatedAt: new Date().toISOString(),
    partial: sources.missingLessons.length > 0,
  };

  return {
    material: {
      summary,
      concepts,
      formulas,
      examPoints,
      mindMap,
      review,
      meta,
    },
    processedIds: meta.processedLessonIds,
  };
}
