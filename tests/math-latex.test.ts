import { describe, expect, it } from "vitest";
import { ensureMathDelimiters, splitMathText } from "../src/lib/math/latex";
import { parseAlternatives } from "../src/lib/questions/schemas";

describe("ensureMathDelimiters", () => {
  it("envolve alternativas que são apenas LaTeX", () => {
    expect(ensureMathDelimiters("\\frac{1}{3}")).toBe("$\\frac{1}{3}$");
    expect(ensureMathDelimiters("\\infty")).toBe("$\\infty$");
    expect(ensureMathDelimiters("0")).toBe("0");
  });

  it("mantém fórmulas que já têm delimitadores", () => {
    expect(ensureMathDelimiters("$\\frac{1}{3}$")).toBe("$\\frac{1}{3}$");
    expect(ensureMathDelimiters("$$\\lim_{x\\to0} f(x)$$")).toBe("$$\\lim_{x\\to0} f(x)$$");
  });

  it("envolve LaTeX com variáveis soltas, mas não sentenças", () => {
    expect(ensureMathDelimiters("\\frac{d}{dx} f(x)")).toBe("$\\frac{d}{dx} f(x)$");
    expect(ensureMathDelimiters("A taxa é \\frac{1}{3} do total")).toBe("A taxa é \\frac{1}{3} do total");
  });

  it("preserva valores vazios ou textos sem LaTeX", () => {
    expect(ensureMathDelimiters("")).toBe("");
    expect(ensureMathDelimiters("   ")).toBe("   ");
    expect(ensureMathDelimiters("nenhuma das anteriores")).toBe("nenhuma das anteriores");
  });
});

describe("parseAlternatives com matemática", () => {
  it("aplica delimitadores nas alternativas lidas do banco", () => {
    const raw = JSON.stringify([
      { key: "a", text: "\\frac{1}{3}" },
      { key: "b", text: "\\frac{1}{6}" },
      { key: "c", text: "0" },
    ]);

    const alternatives = parseAlternatives(raw);

    expect(alternatives).toEqual([
      { key: "A", text: "$\\frac{1}{3}$" },
      { key: "B", text: "$\\frac{1}{6}$" },
      { key: "C", text: "0" },
    ]);
    expect(splitMathText(alternatives[0].text)).toEqual([
      { type: "math", value: "\\frac{1}{3}", display: false },
    ]);
  });

  it("retorna lista vazia para JSON inválido", () => {
    expect(parseAlternatives("nao-e-json")).toEqual([]);
  });
});
