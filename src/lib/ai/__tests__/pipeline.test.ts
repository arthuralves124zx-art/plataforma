import { describe, expect, it } from "vitest";
import type { AiMaterial, MaterialContext } from "../material-schema";
import { analysisSchema } from "../material-schema";
import { mergeAnalyses, normalizeMaterial } from "../pipeline";

const context: MaterialContext = {
  lessonTitle: "OS AXIOMAS DE EUCLIDES",
  lessonDurationSec: 1076,
  transcriptId: "t1",
  transcriptText:
    "Axiomas são princípios em que as ideias se fundamentam. O cavalo se move em L. Tudo é construído a partir das regras.",
  segments: [
    { id: "s1", seq: 0, startSec: 73.562, endSec: 103.571, text: "Axiomas ou postulados? São princípios em que as ideias se fundamentam." },
    { id: "s2", seq: 1, startSec: 103.571, endSec: 134.566, text: "O cavalo se move em L, é uma regra do jogo. Não tem explicação." },
    { id: "s3", seq: 2, startSec: 134.566, endSec: 150.407, text: "Tudo é construído a partir dessas regras." },
  ],
};

const aiMaterial: AiMaterial = {
  summary: {
    overview: "A aula apresenta os axiomas como as regras fundamentais da matemática.",
    topics: [
      {
        title: "Axiomas e postulados",
        explanation: "São princípios fundamentais aceitos como verdadeiros sem demonstração.",
        keyIdea: "Os axiomas são as regras do jogo matemático.",
        characteristics: ["Funcionam como ponto de partida", "Sustentam demonstrações"],
        classifications: ["Axiomas", "Postulados"],
        rules: ["Não precisam ser demonstrados"],
        examples: [
          { description: "O movimento do cavalo em L é uma regra do xadrez aceita sem explicação.", provenance: "lesson", time: { startSec: 103, endSec: 130 } },
        ],
        applications: ["Construção de teorias"],
        relations: [{ term: "Demonstrações", description: "São construídas sobre os axiomas", time: { startSec: 134 } }],
        time: { startSec: 73, endSec: 150 },
        provenance: "lesson",
        children: [],
      },
      {
        title: "Exemplo sem tempo",
        explanation: "Um tópico que veio sem referência temporal.",
        keyIdea: "",
        characteristics: [],
        classifications: [],
        rules: [],
        examples: [],
        applications: [],
        relations: [],
        time: null,
        provenance: "lesson",
        children: [],
      },
    ],
  },
  concepts: [
    {
      term: "Axiomas",
      definition: "Princípios fundamentais aceitos como verdadeiros.",
      explanation: "São as regras básicas de um sistema.",
      characteristics: ["Não exigem demonstração"],
      classifications: [],
      examples: [],
      relations: [],
      complement: "Também aparecem em lógica formal.",
      examComplement: "",
      time: { startSec: 73, endSec: 103 },
      provenance: "lesson",
    },
    {
      term: "Axiomas",
      definition: "Definição duplicada que deve ser descartada.",
      explanation: "",
      characteristics: [],
      classifications: [],
      examples: [],
      relations: [],
      complement: "",
      examComplement: "",
      time: null,
      provenance: "lesson",
    },
  ],
  formulas: [
    {
      name: "Área do cubo",
      expression: "$A = 6a^2$",
      variables: [{ symbol: "a", meaning: "aresta", unit: "m" }],
      whenToUse: "para calcular a superfície de um cubo",
      unitNotes: "unidade de área",
      lessonExample: "Cubo de aresta 1",
      interpretation: "resultado em unidades quadradas",
      derivation: ["seis faces iguais"],
      complement: "",
      examComplement: "",
      time: { startSec: 134, endSec: 150 },
      provenance: "lesson",
    },
  ],
  examPoints: [
    {
      text: "Os axiomas vão cair na prova de matemática.",
      category: "definicao",
      emphasis: "alta",
      time: { startSec: 73, endSec: 103 },
      provenance: "lesson",
    },
  ],
  review: {
    keyPoints: [{ text: "Axiomas são regras fundamentais.", time: { startSec: 73 } }],
    mustKnowConcepts: [],
    essentialFormulas: [],
    relations: [],
    finalSynthesis: "Axiomas sustentam todo o restante da teoria.",
  },
  flashcards: [
    {
      front: "O que são axiomas?",
      back: "Princípios fundamentais aceitos como verdadeiros.",
      hint: "",
      tags: ["definição"],
      time: { startSec: 73, endSec: 103 },
      provenance: "lesson",
    },
  ],
  warnings: [],
};

const analysis = analysisSchema.parse({
  subject: "Matemática",
  overview: "Aula sobre axiomas.",
  topics: [
    {
      title: "Axiomas e postulados",
      summary: "Definição e exemplo do xadrez.",
      startSec: 73,
      endSec: 150,
      definitions: [{ term: "Teorema", definition: "Resultado demonstrado a partir de axiomas.", startSec: 134 }],
      formulas: [{ name: "Volume do cubo", expression: "V = a^3", startSec: 134 }],
      emphasis: [{ note: "Axiomas são aceitos sem demonstração.", startSec: 103 }],
    },
  ],
  warnings: ["A transcrição tem poucos trechos."],
});

describe("mergeAnalyses", () => {
  it("funde partes mantendo ordem, unindo tempos e removendo duplicatas", () => {
    const merged = mergeAnalyses([
      analysis,
      analysisSchema.parse({
        subject: "Matemática",
        overview: "Axiomas são regras.",
        topics: [
          {
            title: "Axiomas e postulados",
            summary: "Complemento.",
            startSec: "01:00",
            endSec: "02:00",
            definitions: [{ term: "Teorema", definition: "Duplicado." }],
          },
        ],
        warnings: ["Outro aviso."],
      }),
    ]);

    expect(merged.topics).toHaveLength(1);
    expect(merged.topics[0].startSec).toBe(60);
    expect(merged.topics[0].endSec).toBe(150);
    expect(merged.topics[0].definitions).toHaveLength(1);
    expect(merged.warnings).toHaveLength(2);
  });
});

describe("normalizeMaterial", () => {
  it("valida timestamps, descarta duplicatas, marca complementos e deriva o mapa mental", () => {
    const material = normalizeMaterial(aiMaterial, {
      context,
      analysis,
      transcriptTruncated: false,
      analyzedChunks: 1,
      transcriptHash: "hash",
    });

    expect(material.summary.topics).toHaveLength(2);
    expect(material.summary.topics[0].time).toEqual({
      startSec: 73.562,
      endSec: 150.407,
      sourceSegmentIds: ["s1", "s2", "s3"],
      approximate: false,
    });
    expect(material.summary.topics[0].examples[0].time?.sourceSegmentIds.length).toBeGreaterThan(0);

    // Tópico sem tempo confiável não pode continuar atribuído ao professor.
    expect(material.summary.topics[1].time).toBeNull();
    expect(material.summary.topics[1].provenance).toBe("ai_complement");

    // Conceito duplicado é removido; fórmula recuperada da análise entra no material.
    expect(material.concepts).toHaveLength(2);
    expect(material.concepts.map((concept) => concept.term)).toContain("Teorema");
    expect(material.formulas).toHaveLength(2);
    expect(material.formulas.map((formula) => formula.name)).toContain("Volume do cubo");
    expect(material.formulas[0].expression).toBe("A = 6a^{2}");

    // Conteúdo complementar para prova é identificado sem afirmar que cairá na prova.
    expect(material.examPoints.some((point) => point.text.includes("vai cair na prova"))).toBe(false);
    expect(material.examPoints.some((point) => point.category === "enfase")).toBe(true);

    // O mapa mental é coerente e referencia itens existentes.
    expect(material.mindMap.root.children.length).toBeGreaterThan(0);
    const refs = material.mindMap.root.children
      .flatMap(function walk(node): { type: string; id: string }[] {
        return [...(node.ref ? [node.ref] : []), ...node.children.flatMap(walk)];
      });
    const conceptIds = new Set(material.concepts.map((concept) => concept.id));
    const topicIds = new Set(material.summary.topics.map((topic) => topic.id));
    for (const ref of refs) {
      if (ref.type === "concept") expect(conceptIds.has(ref.id)).toBe(true);
      if (ref.type === "topic") expect(topicIds.has(ref.id)).toBe(true);
    }

    expect(material.meta.segmentCount).toBe(3);
    expect(material.meta.warnings.length).toBeGreaterThan(0);
    expect(material.meta.warnings.join(" ")).toContain("cobre aproximadamente");
  });

  it("não inventa timestamps quando a transcrição não tem segmentos", () => {
    const material = normalizeMaterial(aiMaterial, {
      context: { ...context, segments: [] },
      analysis,
      transcriptTruncated: false,
      analyzedChunks: 1,
      transcriptHash: "hash",
    });
    expect(material.summary.topics[0].time).toBeNull();
    expect(material.meta.warnings.join(" ")).toContain("não possui marcações de tempo");
  });
});
