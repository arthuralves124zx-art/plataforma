import { describe, expect, it } from "vitest";
import type { ModuleMaterialSections } from "../types";
import { matchTimeRef, sourceHashFor, type ProcessedLesson } from "../sources";
import { aiModuleMaterialSchema } from "../schema";
import {
  favoriteView,
  isFavoriteKind,
  isModuleMaterialStale,
  serializeModuleMaterial,
  type ModuleMaterialRow,
} from "../store";

const time = {
  startSec: 73.562,
  endSec: 103.571,
  sourceSegmentIds: ["s1"],
  approximate: false,
};

const sections: ModuleMaterialSections = {
  summary: { overview: "Visão geral do módulo.", topics: [] },
  concepts: [],
  formulas: [],
  examPoints: [],
  mindMap: {
    root: {
      id: "root",
      label: "Módulo",
      detail: "",
      kind: "root",
      ref: null,
      time: null,
      children: [],
    },
    crossLinks: [],
  },
  review: {
    keyPoints: [],
    mustKnowConcepts: [],
    essentialFormulas: [],
    relations: [],
    finalSynthesis: "",
  },
};

function materialRow(overrides: Partial<ModuleMaterialRow> = {}): ModuleMaterialRow {
  return {
    id: "material-1",
    moduleId: "module-1",
    status: "completed",
    pipelineVersion: "1.0.0",
    sourceHash: "hash-1",
    completedLessons: 2,
    totalLessons: 4,
    summaryJson: JSON.stringify(sections.summary),
    mindMapJson: JSON.stringify(sections.mindMap),
    formulasJson: JSON.stringify(sections.formulas),
    conceptsJson: JSON.stringify(sections.concepts),
    examPointsJson: JSON.stringify(sections.examPoints),
    reviewJson: JSON.stringify(sections.review),
    metaJson: JSON.stringify({ pipelineVersion: "1.0.0", sourceHash: "hash-1", partial: true }),
    generatedById: "user-1",
    lastError: null,
    createdAt: new Date("2026-12-01T10:00:00Z"),
    updatedAt: new Date("2026-12-02T10:00:00Z"),
    ...overrides,
  };
}

function processed(overrides: {
  lessonId?: string;
  updatedAt?: Date;
  transcriptHash?: string;
  pipelineVersion?: string;
  timeRefs?: Map<string, typeof time>;
} = {}): ProcessedLesson {
  return {
    lesson: { id: overrides.lessonId ?? "lesson-1" },
    material: {
      updatedAt: overrides.updatedAt ?? new Date("2026-12-01T00:00:00Z"),
      transcriptHash: overrides.transcriptHash ?? "transcript-1",
      pipelineVersion: overrides.pipelineVersion ?? "2.0.0",
    },
    legacy: false,
    stale: false,
    timeRefs: overrides.timeRefs ?? new Map([["73.6", time]]),
    cards: [],
  } as unknown as ProcessedLesson;
}

describe("serializeModuleMaterial", () => {
  it("monta as seções quando todos os JSONs são válidos", () => {
    const view = serializeModuleMaterial(materialRow());
    expect(view.summary).toEqual(sections.summary);
    expect(view.mindMap).toEqual(sections.mindMap);
    expect(view.review).toEqual(sections.review);
    expect(view.completedLessons).toBe(2);
    expect(view.totalLessons).toBe(4);
  });

  it("não entrega seções parciais quando falta uma peça", () => {
    const view = serializeModuleMaterial(materialRow({ summaryJson: null }));
    expect(view.summary).toBeNull();
    expect(view.concepts).toBeNull();
    expect(view.review).toBeNull();
  });

  it("tolera JSON inválido sem lançar", () => {
    const view = serializeModuleMaterial(materialRow({ reviewJson: "{invalido" }));
    expect(view.review).toBeNull();
    expect(view.summary).toBeNull();
  });
});

describe("isModuleMaterialStale", () => {
  it("não marca material inexistente ou em andamento como desatualizado", () => {
    expect(isModuleMaterialStale(null, "hash-1")).toBe(false);
    expect(isModuleMaterialStale({ status: "generating", sourceHash: "velho", pipelineVersion: "1.0.0" }, "hash-1")).toBe(false);
  });

  it("compara hash e versão do pipeline", () => {
    expect(isModuleMaterialStale({ status: "completed", sourceHash: "hash-1", pipelineVersion: "1.0.0" }, "hash-1")).toBe(false);
    expect(isModuleMaterialStale({ status: "completed", sourceHash: "hash-1", pipelineVersion: "1.0.0" }, "hash-2")).toBe(true);
    expect(isModuleMaterialStale({ status: "completed", sourceHash: "hash-1", pipelineVersion: "0.9.0" }, "hash-1")).toBe(true);
  });
});

describe("favoritos", () => {
  it("aceita apenas os tipos suportados pela Central", () => {
    expect(isFavoriteKind("formula")).toBe(true);
    expect(isFavoriteKind("mind_map")).toBe(true);
    expect(isFavoriteKind("flashcard")).toBe(false);
    expect(isFavoriteKind("module")).toBe(false);
  });

  it("converte a linha persistida em visão com contexto", () => {
    const view = favoriteView({
      id: "fav-1",
      moduleId: "module-1",
      kind: "concept",
      itemId: "concept-1",
      label: "Função afim",
      contextJson: JSON.stringify({ lessonId: "lesson-1", startSec: 73.5 }),
      createdAt: new Date("2026-12-01T10:00:00Z"),
    });
    expect(view.kind).toBe("concept");
    expect(view.context).toEqual({ lessonId: "lesson-1", startSec: 73.5 });
  });

  it("trata contexto ausente ou inválido como null", () => {
    const view = favoriteView({
      id: "fav-2",
      moduleId: "module-1",
      kind: "formula",
      itemId: "formula-1",
      label: "Bhaskara",
      contextJson: "não é json",
      createdAt: new Date("2026-12-01T10:00:00Z"),
    });
    expect(view.context).toBeNull();
  });
});

describe("matchTimeRef", () => {
  it("ancora horários próximos (até 4 s) no timestamp real da aula", () => {
    const lesson = processed();
    expect(matchTimeRef(lesson, 75)?.startSec).toBe(73.562);
  });

  it("descarta horários distantes para não inventar referência", () => {
    const lesson = processed();
    expect(matchTimeRef(lesson, 120)).toBeNull();
  });

  it("devolve null para valores ausentes ou inválidos", () => {
    const lesson = processed();
    expect(matchTimeRef(lesson, null)).toBeNull();
    expect(matchTimeRef(lesson, Number.NaN)).toBeNull();
    expect(matchTimeRef(processed({ timeRefs: new Map() }), 73)).toBeNull();
  });
});

describe("sourceHashFor", () => {
  it("é estável para o mesmo material", () => {
    expect(sourceHashFor([processed()], 4, "module-1")).toBe(sourceHashFor([processed()], 4, "module-1"));
  });

  it("muda quando a aula, o total ou a versão do material muda", () => {
    const base = sourceHashFor([processed()], 4, "module-1");
    expect(sourceHashFor([processed()], 5, "module-1")).not.toBe(base);
    expect(sourceHashFor([processed({ lessonId: "lesson-2" })], 4, "module-1")).not.toBe(base);
    expect(sourceHashFor([processed()], 4, "module-2")).not.toBe(base);
    expect(sourceHashFor([processed({ transcriptHash: "transcript-2" })], 4, "module-1")).not.toBe(base);
  });
});

describe("aiModuleMaterialSchema", () => {
  it("normaliza relógio para segundos e preserva lessonIndex", () => {
    const parsed = aiModuleMaterialSchema.parse({
      overview: "Síntese.",
      topics: [
        {
          title: "Tópico",
          explanation: "Explicação.",
          lessonIndex: 0,
          time: { startSec: "01:13" },
          children: [{ title: "Subtópico", explanation: "Detalhe.", lessonIndex: 1, time: { startSec: "00:00:05" } }],
        },
      ],
      concepts: [],
      formulas: [],
      examPoints: [],
      review: { keyPoints: ["Ponto solto"], mustKnowConcepts: [], essentialFormulas: [], relations: [], finalSynthesis: "" },
      warnings: [],
    });
    expect(parsed.topics[0].time?.startSec).toBe(73);
    expect(parsed.topics[0].children[0].time?.startSec).toBe(5);
    expect(parsed.review.keyPoints[0]).toEqual({ text: "Ponto solto", lessonIndex: null, time: null });
  });

  it("aceita timestamps ausentes e limita horários inválidos a null", () => {
    const parsed = aiModuleMaterialSchema.parse({
      overview: "Síntese.",
      topics: [{ title: "Tópico", explanation: "Explicação.", time: { startSec: "" }, children: [] }],
      concepts: [],
      formulas: [],
      examPoints: [],
      review: { keyPoints: [], mustKnowConcepts: [], essentialFormulas: [], relations: [], finalSynthesis: "" },
      warnings: [],
    });
    expect(parsed.topics[0].time?.startSec).toBeNull();
    expect(parsed.topics[0].lessonIndex).toBeUndefined();
  });

  it("rejeita payload sem overview", () => {
    expect(() => aiModuleMaterialSchema.parse({ topics: [] })).toThrow();
  });
});
