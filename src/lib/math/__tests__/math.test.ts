import { describe, expect, it } from "vitest";
import { renderMathToHtml } from "../katex";
import { splitMathText, stripMathDelimiters, toLatex } from "../latex";

describe("toLatex", () => {
  it("transforma frações com barra em frações verticais", () => {
    expect(toLatex("A/B + C/D = (A + C) / (B + D)")).toBe(
      "\\frac{A}{B} + \\frac{C}{D} = \\frac{A + C}{B + D}",
    );
  });

  it("converte multiplicação e expoentes do material legado", () => {
    expect(toLatex("6 * a^2")).toBe("6 \\cdot a^{2}");
    expect(toLatex("a * a * a")).toBe("a \\cdot a \\cdot a");
  });

  it("preserva expressões que já são LaTeX", () => {
    expect(toLatex("\\theta = \\frac{s}{r}")).toBe("\\theta = \\frac{s}{r}");
    expect(toLatex("\\frac{\\text{comprimento do arco}}{\\text{raio}}")).toBe(
      "\\frac{\\text{comprimento do arco}}{\\text{raio}}",
    );
  });

  it("normaliza símbolos unicode e raízes", () => {
    expect(toLatex("π × r²")).toBe("\\pi \\times r^{2}");
    expect(toLatex("√(x + 1)")).toBe("\\sqrt{x + 1}");
    expect(toLatex("v₀ + a·t")).toBe("v_{0} + a \\cdot t");
  });

  it("combina raiz, fração e expoente em fórmulas compostas", () => {
    expect(toLatex("x = (-b ± √(b^2 - 4ac)) / (2a)")).toBe(
      "x = \\frac{-b \\pm \\sqrt{b^{2} - 4ac}}{2a}",
    );
  });

  it("remove delimitadores matemáticos", () => {
    expect(stripMathDelimiters("$x^2$")).toBe("x^2");
    expect(stripMathDelimiters("$$x^2$$")).toBe("x^2");
    expect(stripMathDelimiters("\\[x^2\\]")).toBe("x^2");
    expect(toLatex("$\\frac{a}{b}$")).toBe("\\frac{a}{b}");
  });

  it("escapa porcentagem para não comentar o resto da fórmula", () => {
    expect(toLatex("50% de x")).toContain("\\%");
  });
});

describe("splitMathText", () => {
  it("separa fórmulas inline e em bloco", () => {
    const parts = splitMathText("A fórmula é $x^2$ e a equação $$y = mx + b$$.");
    expect(parts).toEqual([
      { type: "text", value: "A fórmula é ", display: false },
      { type: "math", value: "x^2", display: false },
      { type: "text", value: " e a equação ", display: false },
      { type: "math", value: "y = mx + b", display: true },
      { type: "text", value: ".", display: false },
    ]);
  });

  it("aceita os delimitadores LaTeX clássicos", () => {
    const parts = splitMathText("inline \\(a+b\\) e bloco \\[c+d\\]");
    expect(parts.filter((part) => part.type === "math")).toEqual([
      { type: "math", value: "a+b", display: false },
      { type: "math", value: "c+d", display: true },
    ]);
  });

  it("mantém texto sem matemática em um único trecho", () => {
    expect(splitMathText("texto comum")).toEqual([{ type: "text", value: "texto comum", display: false }]);
  });
});

describe("renderMathToHtml", () => {
  it("renderiza fórmulas válidas", () => {
    expect(renderMathToHtml("\\frac{a}{b}", true)).toContain("katex");
    expect(renderMathToHtml("A/B", false)).toContain("katex");
  });

  it("não quebra a página com LaTeX inválido", () => {
    expect(renderMathToHtml("\\frac{a", true)).toBeNull();
    expect(renderMathToHtml("", false)).toBeNull();
  });
});
