import { describe, expect, it } from "vitest";
import { buildMindMap } from "../mind-map";
import type {
  StoredMaterial,
  StudyConcept,
  StudyExamPoint,
  StudyFlashcard,
  StudyFormula,
  SummaryTopic,
  TimeRef,
} from "../material-schema";
import { mergeStudyMaterials } from "../pipeline";
import { coverageEnd, coverageTotal, coversDuration, mergeRanges } from "../timestamps";

function at(startSec: number, endSec: number): TimeRef {
  return {
    startSec,
    endSec,
    sourceSegmentIds: [`s-${startSec}`],
    approximate: false,
  };
}

function topic(title: string, explanation: string, startSec: number, endSec: number): SummaryTopic {
  return {
    id: `topico-${title.toLowerCase().replace(/\s+/g, "-")}-0`,
    title,
    explanation,
    keyIdea: "",
    characteristics: [],
    classifications: [],
    rules: [],
    examples: [],
    applications: [],
    relations: [],
    time: at(startSec, endSec),
    provenance: "lesson",
    children: [],
  };
}

function concept(term: string, definition: string, explanation: string): StudyConcept {
  return {
    id: `conceito-${term.toLowerCase().replace(/\s+/g, "-")}-0`,
    term,
    definition,
    explanation,
    characteristics: [],
    classifications: [],
    examples: [],
    relations: [],
    complement: "",
    examComplement: "",
    time: at(10, 30),
    provenance: "lesson",
  };
}

function formula(name: string, expression: string): StudyFormula {
  return {
    id: `formula-${name.toLowerCase().replace(/\s+/g, "-")}-0`,
    name,
    expression,
    variables: [],
    whenToUse: "",
    unitNotes: "",
    lessonExample: "",
    interpretation: "",
    derivation: [],
    complement: "",
    examComplement: "",
    time: at(10, 30),
    provenance: "lesson",
  };
}

function examPoint(text: string): StudyExamPoint {
  return {
    id: `prova-${text.toLowerCase().replace(/\s+/g, "-")}-0`,
    text,
    category: "definicao",
    emphasis: "alta",
    time: at(10, 30),
    provenance: "lesson",
  };
}

function flashcard(front: string, back: string): StudyFlashcard {
  return {
    id: `cartao-${front.toLowerCase().replace(/\s+/g, "-")}-0`,
    front,
    back,
    hint: "",
    tags: [],
    time: at(10, 30),
    provenance: "lesson",
  };
}

function material(parts: {
  overview: string;
  topics: SummaryTopic[];
  concepts: StudyConcept[];
  formulas: StudyFormula[];
  examPoints: StudyExamPoint[];
  flashcards: StudyFlashcard[];
  keyPoints: string[];
  finalSynthesis: string;
  coverage: { start: number; end: number }[];
}): StoredMaterial {
  const mindMap = buildMindMap({
    lessonTitle: "Geometria",
    overview: parts.overview,
    topics: parts.topics,
    concepts: parts.concepts,
    formulas: parts.formulas,
  });
  return {
    summary: { overview: parts.overview, topics: parts.topics },
    concepts: parts.concepts,
    formulas: parts.formulas,
    examPoints: parts.examPoints,
    mindMap,
    review: {
      keyPoints: parts.keyPoints.map((text, index) => ({ id: `revisao-${index}`, text, time: at(10, 30) })),
      mustKnowConcepts: [],
      essentialFormulas: [],
      relations: [],
      finalSynthesis: parts.finalSynthesis,
    },
    flashcards: parts.flashcards,
    meta: {
      pipelineVersion: "2.0.0",
      transcriptHash: "hash-antigo",
      transcriptChars: 100,
      segmentCount: 2,
      analyzedChunks: 1,
      coverage: parts.coverage,
      warnings: [],
      generatedAt: new Date(0).toISOString(),
    },
  };
}

const existing = material({
  overview: "Resumo antigo sobre a lei de Spencer.",
  topics: [topic("Lei de Spencer", "Explicação antiga da lei.", 0, 30)],
  concepts: [concept("Lei de Spencer", "Definição antiga.", "Explicação antiga.")],
  formulas: [formula("Superfície do cubo", "A = 6a^2")],
  examPoints: [examPoint("A superfície cresce ao quadrado.")],
  flashcards: [flashcard("O que diz a lei de Spencer?", "Resposta antiga.")],
  keyPoints: ["Ponto antigo"],
  finalSynthesis: "Síntese antiga.",
  coverage: [{ start: 0, end: 30 }],
});

const delta = material({
  overview: "Novo trecho sobre volume.",
  topics: [
    topic("Lei de Spencer", "Complemento novo sobre a lei.", 30, 60),
    topic("Volume do cubo", "O volume cresce ao cubo.", 30, 60),
  ],
  concepts: [
    concept("Lei de Spencer", "Definição antiga.", "Complemento novo."),
    concept("Volume do cubo", "Definição nova.", "Explicação nova."),
  ],
  formulas: [formula("Superfície do cubo", "A=6a^{2}"), formula("Volume do cubo", "V = a^3")],
  examPoints: [examPoint("A superfície cresce ao quadrado."), examPoint("O volume cresce ao cubo.")],
  flashcards: [
    flashcard("O que diz a lei de Spencer?", "Resposta complementar."),
    flashcard("Como calcular o volume do cubo?", "a^3"),
  ],
  keyPoints: ["Ponto antigo", "Ponto novo"],
  finalSynthesis: "Síntese nova.",
  coverage: [{ start: 30, end: 60 }],
});

describe("mergeStudyMaterials", () => {
  it("preserva o material anterior e acrescenta somente o que é novo", () => {
    const merged = mergeStudyMaterials(existing, delta, {
      lessonTitle: "Geometria",
      transcriptHash: "hash-novo",
      transcriptChars: 200,
      segmentCount: 4,
      analyzedChunks: 3,
      lessonDurationSec: 120,
    });

    expect(merged.summary.topics.map((item) => item.title)).toEqual(["Lei de Spencer", "Volume do cubo"]);
    expect(merged.concepts.map((item) => item.term)).toEqual(["Lei de Spencer", "Volume do cubo"]);
    expect(merged.formulas).toHaveLength(2);
    expect(merged.examPoints).toHaveLength(2);
    expect(merged.flashcards).toHaveLength(2);
    expect(merged.review.keyPoints).toHaveLength(2);

    expect(merged.summary.overview).toContain("Resumo antigo");
    expect(merged.summary.overview).toContain("Novo trecho");
    expect(merged.review.finalSynthesis).toContain("Síntese antiga");
    expect(merged.review.finalSynthesis).toContain("Síntese nova");
  });

  it("mantém o id e o texto antigos ao fundir itens repetidos", () => {
    const merged = mergeStudyMaterials(existing, delta, {
      transcriptHash: "hash-novo",
      transcriptChars: 200,
      segmentCount: 4,
      analyzedChunks: 3,
      lessonDurationSec: 120,
    });

    expect(merged.summary.topics[0].id).toBe(existing.summary.topics[0].id);
    expect(merged.summary.topics[0].explanation).toContain("Explicação antiga");
    expect(merged.summary.topics[0].explanation).toContain("Complemento novo");

    expect(merged.concepts[0].id).toBe(existing.concepts[0].id);
    expect(merged.concepts[0].definition).toBe("Definição antiga.");
    expect(merged.concepts[0].explanation).toContain("Complemento novo");

    expect(merged.formulas[0].id).toBe(existing.formulas[0].id);
    expect(merged.formulas[0].expression).toBe("A = 6a^2");
    expect(merged.flashcards[0].back).toBe("Resposta antiga.");
  });

  it("une a cobertura, atualiza o hash e recalcula os chunks analisados", () => {
    const merged = mergeStudyMaterials(existing, delta, {
      transcriptHash: "hash-novo",
      transcriptChars: 200,
      segmentCount: 4,
      analyzedChunks: 3,
      lessonDurationSec: 120,
    });

    expect(merged.meta.coverage).toEqual([{ start: 0, end: 60 }]);
    expect(merged.meta.transcriptHash).toBe("hash-novo");
    expect(merged.meta.transcriptChars).toBe(200);
    expect(merged.meta.segmentCount).toBe(4);
    expect(merged.meta.analyzedChunks).toBe(3);
    expect(merged.meta.warnings.join(" ")).toContain("50% da duração");
  });
});

describe("cobertura de análise", () => {
  it("une intervalos sobrepostos e quase colados", () => {
    expect(
      mergeRanges([
        { start: 30, end: 40 },
        { start: 0, end: 10 },
        { start: 10.5, end: 20 },
        { start: 60, end: 70 },
      ]),
    ).toEqual([
      { start: 0, end: 20 },
      { start: 30, end: 40 },
      { start: 60, end: 70 },
    ]);
  });

  it("calcula total coberto e último ponto analisado", () => {
    const ranges = [
      { start: 0, end: 10 },
      { start: 5, end: 20 },
      { start: 30, end: 40 },
    ];
    expect(coverageTotal(ranges)).toBe(30);
    expect(coverageEnd(ranges)).toBe(40);
  });

  it("detecta quando a cobertura chega ao fim da aula", () => {
    expect(coversDuration([{ start: 0, end: 95 }], 100)).toBe(true);
    expect(coversDuration([{ start: 0, end: 40 }], 100)).toBe(false);
    expect(coversDuration([{ start: 0, end: 40 }], null)).toBe(true);
  });
});
