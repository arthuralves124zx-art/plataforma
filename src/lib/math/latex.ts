/**
 * Normalização de matemática vinda da IA ou de materiais antigos.
 *
 * A renderização (KaTeX) fica em `./katex`. Este arquivo é puro para poder ser
 * usado também no servidor (pipeline/consolidação) sem carregar o KaTeX.
 */

export type MathSegment = {
  type: "text" | "math";
  value: string;
  /** `true` para equações em bloco ($$...$$ ou \[...\]). */
  display: boolean;
};

const GREEK: Record<string, string> = {
  alpha: "\\alpha",
  beta: "\\beta",
  gamma: "\\gamma",
  delta: "\\delta",
  epsilon: "\\epsilon",
  zeta: "\\zeta",
  eta: "\\eta",
  theta: "\\theta",
  iota: "\\iota",
  kappa: "\\kappa",
  lambda: "\\lambda",
  mu: "\\mu",
  nu: "\\nu",
  xi: "\\xi",
  pi: "\\pi",
  rho: "\\rho",
  sigma: "\\sigma",
  tau: "\\tau",
  upsilon: "\\upsilon",
  phi: "\\phi",
  chi: "\\chi",
  psi: "\\psi",
  omega: "\\omega",
  Gamma: "\\Gamma",
  Delta: "\\Delta",
  Theta: "\\Theta",
  Lambda: "\\Lambda",
  Xi: "\\Xi",
  Pi: "\\Pi",
  Sigma: "\\Sigma",
  Phi: "\\Phi",
  Psi: "\\Psi",
  Omega: "\\Omega",
};

const FUNCTIONS: Record<string, string> = {
  sen: "\\operatorname{sen}",
  tg: "\\tan",
  cotg: "\\cot",
  cossec: "\\csc",
  arcsen: "\\operatorname{arcsen}",
  arctg: "\\arctan",
  arcseno: "\\operatorname{arcsen}",
  log: "\\log",
  ln: "\\ln",
  lim: "\\lim",
  max: "\\max",
  min: "\\min",
  sin: "\\sin",
  cos: "\\cos",
  tan: "\\tan",
  exp: "\\exp",
  det: "\\det",
};

const SYMBOLS: [RegExp, string][] = [
  [/×/g, " \\times "],
  [/÷/g, " \\div "],
  [/·/g, " \\cdot "],
  [/∙/g, " \\cdot "],
  [/[−–—]/g, "-"],
  [/≤/g, " \\le "],
  [/≥/g, " \\ge "],
  [/≠/g, " \\ne "],
  [/≈/g, " \\approx "],
  [/≡/g, " \\equiv "],
  [/±/g, " \\pm "],
  [/∞/g, " \\infty "],
  [/→/g, " \\to "],
  [/←/g, " \\leftarrow "],
  [/⇒/g, " \\Rightarrow "],
  [/⇔/g, " \\Leftrightarrow "],
  [/∈/g, " \\in "],
  [/∉/g, " \\notin "],
  [/⊂/g, " \\subset "],
  [/⊆/g, " \\subseteq "],
  [/∪/g, " \\cup "],
  [/∩/g, " \\cap "],
  [/√/g, " \\sqrt "],
  [/π/g, " \\pi "],
  [/θ/g, " \\theta "],
  [/α/g, " \\alpha "],
  [/β/g, " \\beta "],
  [/γ/g, " \\gamma "],
  [/λ/g, " \\lambda "],
  [/μ/g, " \\mu "],
  [/σ/g, " \\sigma "],
  [/φ/g, " \\phi "],
  [/ω/g, " \\omega "],
  [/Δ/g, " \\Delta "],
  [/Σ/g, " \\sum "],
  [/°/g, "^{\\circ}"],
];

const SUPERSCRIPTS: Record<string, string> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "⁺": "+",
  "⁻": "-",
  "ⁿ": "n",
  "ⁱ": "i",
};

const SUBSCRIPTS: Record<string, string> = {
  "₀": "0",
  "₁": "1",
  "₂": "2",
  "₃": "3",
  "₄": "4",
  "₅": "5",
  "₆": "6",
  "₇": "7",
  "₈": "8",
  "₉": "9",
  "₊": "+",
  "₋": "-",
  "ₐ": "a",
  "ₑ": "e",
  "ₒ": "o",
  "ₓ": "x",
};

/** Remove delimitadores externos ($, $$, \(...\), \[...\]) de uma expressão. */
export function stripMathDelimiters(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("$$") && trimmed.endsWith("$$")) return trimmed.slice(2, -2).trim();
  if (trimmed.startsWith("\\[") && trimmed.endsWith("\\]")) return trimmed.slice(2, -2).trim();
  if (trimmed.startsWith("\\(") && trimmed.endsWith("\\)")) return trimmed.slice(2, -2).trim();
  if (trimmed.startsWith("$") && trimmed.endsWith("$")) return trimmed.slice(1, -1).trim();
  return trimmed;
}

/** Heurística conservadora: a expressão já usa comandos LaTeX? */
export function isLatex(value: string): boolean {
  return /\\[a-zA-Z]+/.test(value);
}

function stripOuterParens(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("(") && trimmed.endsWith(")")) return trimmed.slice(1, -1).trim();
  return trimmed;
}

function convertFractions(value: string): string {
  const atom = String.raw`(?:\([^()]*\)|[A-Za-z0-9]+(?:\s*[\^_]\s*(?:\{[^}]*\}|[A-Za-z0-9]+))?)`;
  const pattern = new RegExp(`(${atom})\\s*\\/\\s*(${atom})`, "g");
  let current = value;
  // Duas passadas resolvem frações simples encadeadas sem entrar em \frac já criado.
  for (let pass = 0; pass < 2; pass += 1) {
    const next = current.replace(pattern, (_match, numerator: string, denominator: string) => {
      return `\\frac{${stripOuterParens(numerator)}}{${stripOuterParens(denominator)}}`;
    });
    if (next === current) break;
    current = next;
  }
  return current;
}

function normalizeScripts(value: string): string {
  return value
    .replace(/\^\s*(?:\{([^}]*)\}|([A-Za-z0-9]))/g, (_match, braced: string | undefined, single: string | undefined) => {
      return `^{${braced ?? single ?? ""}}`;
    })
    .replace(/_\s*(?:\{([^}]*)\}|([A-Za-z0-9]))/g, (_match, braced: string | undefined, single: string | undefined) => {
      return `_{${braced ?? single ?? ""}}`;
    });
}

function tidyLatex(value: string): string {
  return value
    .replace(/\\left\s*\./g, "\\left.")
    .replace(/\\right\s*\./g, "\\right.")
    // `%` sem escape inicia comentário no TeX e pode esconder o resto da fórmula.
    .replace(/(^|[^\\])%/g, "$1\\%")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Converte expressões matemáticas simples (legado/ASCII) para LaTeX.
 * Expressões que já contêm comandos LaTeX são preservadas.
 */
export function toLatex(raw: string): string {
  const original = stripMathDelimiters(raw);
  if (!original) return "";

  // Se o conteúdo já é LaTeX, não reinterpretamos a expressão.
  if (isLatex(original)) return tidyLatex(original);

  let value = original;

  // Raízes precisam ser tratadas antes da substituição genérica de √.
  value = value
    .replace(/\bsqrt\s*\(([^()]*)\)/gi, (_match, argument: string) => `\\sqrt{${argument.trim()}}`)
    .replace(/√\s*\(([^()]*)\)/g, (_match, argument: string) => `\\sqrt{${argument.trim()}}`);

  for (const [pattern, replacement] of SYMBOLS) value = value.replace(pattern, replacement);

  value = value
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿⁱ]/g, (char) => `^{${SUPERSCRIPTS[char] ?? ""}}`)
    .replace(/[₀₁₂₃₄₅₆₇₈₉₊₋ₐₑₒₓ]/g, (char) => `_{${SUBSCRIPTS[char] ?? ""}}`);

  value = value.replace(/(?<!\\)\b(sen|tg|cotg|cossec|arcsen|arctg|arcseno|log|ln|lim|max|min|sin|cos|tan|exp|det)\b/g, (name) => FUNCTIONS[name] ?? name);
  value = value.replace(/(?<!\\)\b(alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Phi|Psi|Omega)\b/g, (name) => GREEK[name] ?? name);

  value = value
    .replace(/<=/g, " \\le ")
    .replace(/>=/g, " \\ge ")
    .replace(/!=/g, " \\ne ")
    .replace(/->/g, " \\to ");

  value = convertFractions(value);
  value = normalizeScripts(value);
  value = value.replace(/\*/g, " \\cdot ");
  value = value.replace(/(^|[^\\])%/g, "$1\\%");

  return tidyLatex(value);
}

/**
 * Divide um texto em trechos normais e matemáticos.
 * Suporta `$...$`, `$$...$$`, `\(...\)` e `\[...\]`.
 */
export function splitMathText(text: string): MathSegment[] {
  const parts: MathSegment[] = [];
  const pattern = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push({ type: "text", value: text.slice(lastIndex, match.index), display: false });
    const display = Boolean(match[1] ?? match[2]);
    const value = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? "").trim();
    if (value) parts.push({ type: "math", value, display });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) parts.push({ type: "text", value: text.slice(lastIndex), display: false });
  return parts;
}

export function hasMath(text: string): boolean {
  return splitMathText(text).some((part) => part.type === "math");
}

/**
 * Garante delimitadores em valores que são apenas LaTeX. A IA às vezes devolve
 * alternativas como `\frac{1}{3}` sem `$...$`, que apareciam como texto cru.
 *
 * Removemos os comandos LaTeX e procuramos palavras naturais (3+ letras
 * seguidas). Variáveis soltas (`x`, `dx`) e números não contam como prosa, então
 * `\frac{d}{dx} f(x)` recebe delimitadores, enquanto uma frase com "taxa" ou
 * "total" não é envolvida inteira.
 */
export function ensureMathDelimiters(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return value;
  if (hasMath(trimmed)) return value;
  if (!isLatex(trimmed)) return value;
  const prose = trimmed.replace(/\\[a-zA-Z]+/g, " ").match(/[A-Za-zÀ-ÖØ-öø-ÿ]{3,}/g) ?? [];
  if (prose.length > 0) return value;
  return `$${trimmed}$`;
}
