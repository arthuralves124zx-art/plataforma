import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiMaterial } from "../material-schema";
import type { MaterialContext } from "../material-schema";

const { generateGeminiJson } = vi.hoisted(() => ({ generateGeminiJson: vi.fn() }));

vi.mock("../gemini", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../gemini")>();
  return { ...actual, generateGeminiJson };
});

import { generateStudyMaterial } from "../pipeline";

const context: MaterialContext = {
  lessonTitle: "Leis da citologia",
  lessonDurationSec: 2867,
  transcriptId: "t1",
  transcriptText: "A lei de Spencer é a lei da proporção matemática.",
  segments: [
    { id: "s1", seq: 0, startSec: 470.283, endSec: 500.293, text: "A lei de Spencer é a lei da proporção matemática." },
    { id: "s2", seq: 1, startSec: 500.293, endSec: 531.287, text: "A superfície é 6 vezes a ao quadrado." },
  ],
};

const analysis = {
  subject: "Biologia",
  overview: "A aula explica a lei de Spencer.",
  topics: [
    {
      title: "Lei de Spencer",
      summary: "Relação entre superfície e volume.",
      startSec: 470,
      endSec: 531,
      subtopics: [],
      definitions: [],
      examples: [],
      formulas: [{ name: "Superfície do cubo", expression: "A = 6a^2", startSec: 500 }],
      emphasis: [],
    },
  ],
  warnings: [],
};

const material: AiMaterial = {
  summary: {
    overview: "A lei de Spencer relaciona superfície e volume.",
    topics: [
      {
        title: "Lei de Spencer",
        explanation: "Explica por que a proporção entre superfície e volume limita o tamanho celular.",
        keyIdea: "A superfície cresce ao quadrado e o volume ao cubo.",
        characteristics: ["Proporção matemática"],
        classifications: [],
        rules: [],
        examples: [],
        applications: [],
        relations: [],
        time: { startSec: 470, endSec: 531 },
        provenance: "lesson",
        children: [],
      },
    ],
  },
  concepts: [],
  formulas: [
    {
      name: "Superfície do cubo",
      expression: "A = 6a^2",
      variables: [{ symbol: "a", meaning: "aresta", unit: "m" }],
      whenToUse: "para cubos",
      unitNotes: "m²",
      lessonExample: "a = 1",
      interpretation: "área total",
      derivation: [],
      complement: "",
      examComplement: "",
      time: { startSec: 500 },
      provenance: "lesson",
    },
  ],
  examPoints: [],
  review: { keyPoints: [], mustKnowConcepts: [], essentialFormulas: [], relations: [], finalSynthesis: "Síntese." },
  flashcards: [],
  warnings: [],
};

describe("generateStudyMaterial", () => {
  beforeEach(() => {
    generateGeminiJson.mockReset();
  });

  it("faz análise + produção e reaproveita a análise no material final", async () => {
    generateGeminiJson.mockImplementation(async (options: { label?: string }) =>
      options.label?.startsWith("analise") ? analysis : material,
    );

    const result = await generateStudyMaterial(context, { apiKey: "key", model: "m" });

    expect(generateGeminiJson).toHaveBeenCalledTimes(2);
    const labels = generateGeminiJson.mock.calls.map((call) => (call[0] as { label?: string }).label);
    expect(labels).toEqual(["analise-1", "material"]);

    const prompt = (generateGeminiJson.mock.calls[1][0] as { prompt: string }).prompt;
    expect(prompt).toContain("ANÁLISE ESTRUTURADA");
    expect(prompt).toContain("TRANSCRIÇÃO REAL");
    expect(prompt).toContain("[7:50–8:20]");

    expect(result.analysis.topics[0].title).toBe("Lei de Spencer");
    expect(result.material.summary.topics[0].time?.startSec).toBe(470.283);
    expect(result.material.formulas[0].time?.sourceSegmentIds).toContain("s1");
    expect(result.material.meta.pipelineVersion).toBe("2.0.0");
  });

  it("tenta novamente uma vez quando o JSON de produção é inválido", async () => {
    const { GeminiError } = await import("../gemini");
    generateGeminiJson
      .mockImplementationOnce(async () => analysis)
      .mockRejectedValueOnce(new GeminiError("JSON inválido", "invalid", 502))
      .mockImplementationOnce(async () => material);

    const result = await generateStudyMaterial(context, { apiKey: "key", model: "m" });
    expect(generateGeminiJson).toHaveBeenCalledTimes(3);
    expect(result.material.summary.overview).toContain("Spencer");
  });

  it("recusa transcrição vazia sem chamar a IA", async () => {
    await expect(
      generateStudyMaterial({ ...context, transcriptText: "   " }, { apiKey: "key", model: "m" }),
    ).rejects.toMatchObject({ kind: "invalid" });
    expect(generateGeminiJson).not.toHaveBeenCalled();
  });
});
