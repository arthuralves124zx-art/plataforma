import katex from "katex";
import { toLatex } from "./latex";

/**
 * Renderiza LaTeX para HTML usando KaTeX.
 *
 * `throwOnError` é ligado de propósito: quando a expressão é inválida, o
 * componente exibe o texto original em vez de injetar HTML de erro do KaTeX.
 */
export function renderMathToHtml(raw: string, displayMode: boolean): string | null {
  const latex = toLatex(raw.slice(0, 5000));
  if (!latex) return null;

  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: true,
      strict: "ignore",
      trust: false,
      output: "htmlAndMathml",
    });
  } catch {
    return null;
  }
}
