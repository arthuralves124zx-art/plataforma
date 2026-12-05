import { describe, expect, it } from "vitest";
import {
  normalizeAiPayload,
  parseJsonFromText,
  previewForLog,
  promptFingerprint,
} from "../src/lib/ai/normalize-json";

describe("parseJsonFromText", () => {
  it("lê JSON puro", () => {
    expect(parseJsonFromText('{"a":1}')).toEqual({ a: 1 });
  });

  it("remove cercas markdown", () => {
    expect(parseJsonFromText('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it("ignora texto antes e depois do JSON", () => {
    expect(parseJsonFromText('Claro! Aqui está:\n{"a":1}\nEspero ter ajudado.')).toEqual({ a: 1 });
  });

  it("corrige vírgulas finais fora de strings", () => {
    expect(parseJsonFromText('{"a":1,"b":[1,2,],}')).toEqual({ a: 1, b: [1, 2] });
    expect(parseJsonFromText('{"texto":"um, dois,","outro":"três,"}')).toEqual({
      texto: "um, dois,",
      outro: "três,",
    });
  });

  it("falha quando não há JSON", () => {
    expect(() => parseJsonFromText("desculpe, não consegui")).toThrow();
  });
});

describe("normalizeAiPayload", () => {
  it("mapeia aliases de campos para o formato interno", () => {
    const normalized = normalizeAiPayload(
      {
        questoes: [
          {
            enunciado: "Uma pergunta suficientemente longa para o teste de normalização.",
            opcoes: { A: "Certa", B: "Errada 1", C: "Errada 2", D: "Errada 3", E: "Errada 4" },
            gabarito: "a",
            explicacao: "A alternativa A está correta.",
            resolucao: "Passo único.",
            assunto: "Funções",
            subassunto: "Afim",
            nivel: "difícil",
          },
        ],
      },
      "questions",
    ) as { questions: Array<Record<string, unknown>> };

    expect(normalized.questions).toHaveLength(1);
    const question = normalized.questions[0]!;
    expect(question.statement).toContain("Uma pergunta");
    expect(question.alternatives).toEqual([
      { key: "A", text: "Certa" },
      { key: "B", text: "Errada 1" },
      { key: "C", text: "Errada 2" },
      { key: "D", text: "Errada 3" },
      { key: "E", text: "Errada 4" },
    ]);
    expect(question.correctOption).toBe("A");
    expect(question.explanation).toContain("A alternativa A");
    expect(question.resolution).toBe("Passo único.");
    expect(question.topic).toBe("Funções");
    expect(question.subtopic).toBe("Afim");
    expect(question.difficulty).toBe("dificil");
  });

  it("aceita alternativas como lista de strings e gabarito por texto", () => {
    const normalized = normalizeAiPayload(
      {
        questions: [
          {
            statement: "Enunciado válido.",
            alternatives: ["Primeira", "Segunda", "Terceira", "Quarta", "Quinta"],
            answer: "Segunda",
          },
        ],
      },
      "questions",
    ) as { questions: Array<Record<string, unknown>> };

    const question = normalized.questions[0]!;
    expect(question.correctOption).toBe("B");
    expect((question.alternatives as unknown[]).length).toBe(5);
  });

  it("não inventa campos ausentes", () => {
    const normalized = normalizeAiPayload({ questions: [{ statement: "Só o enunciado." }] }, "questions") as {
      questions: Array<Record<string, unknown>>;
    };
    expect(normalized.questions[0]).toEqual({ statement: "Só o enunciado." });
  });

  it("normaliza o passo a passo", () => {
    expect(normalizeAiPayload({ resolution: "Passo 1: resolver." }, "reasoning")).toEqual({
      reasoning: "Passo 1: resolver.",
    });
    expect(normalizeAiPayload("Passo 1: resolver.", "reasoning")).toEqual({
      reasoning: "Passo 1: resolver.",
    });
  });

  it("não altera o payload quando o tipo é none", () => {
    const payload = { answer: "x" };
    expect(normalizeAiPayload(payload, "none")).toBe(payload);
  });
});

describe("logs seguros", () => {
  it("identifica o prompt sem expor o conteúdo", () => {
    const fingerprint = promptFingerprint("prompt secreto");
    expect(fingerprint).toMatch(/^[0-9a-f]{12}$/);
    expect(fingerprint).not.toContain("secreto");
  });

  it("trunca prévias de log", () => {
    expect(previewForLog("x".repeat(2_000), 50).length).toBe(50);
  });
});
