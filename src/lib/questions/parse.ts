import { hasMath, splitMathText } from "@/lib/math/latex";
import type { ExtractedAsset, ExtractedQuestion, PdfLine, QuestionAlternative } from "./types";
import { isAnswerKeyHeader, looksLikeAnswerKeyLine, parseAnswerKey } from "./gabarito";

const MAX_QUESTION_NUMBER = 300;

const NOISE_PATTERNS = [
  /^(p[aá]gina|page)\s*\d+(\s*(de|of)\s*\d+)?$/i,
  /^\d{1,3}$/,
  /^(enem|unesp|fuvest|unicamp|uerj|unifesp)\b.{0,60}\b(19|20)\d{2}\b/i,
  /^(exame nacional do ensino m[eé]dio|vestibular|processo seletivo|prova de conhecimentos)\b/i,
  /^(l[ií]ngua portuguesa|ci[eê]ncias da natureza|ci[eê]ncias humanas|matem[aá]tica e suas tecnologias)\s*$/i,
  /^(caderno|dia)\s*\d+\s*$/i,
  /^fim\s*(da\s*prova)?$/i,
];

export type ParseResult = {
  questions: ExtractedQuestion[];
  gabarito: Map<number, string>;
};

function cleanLine(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function isNoise(text: string): boolean {
  return NOISE_PATTERNS.some((pattern) => pattern.test(text));
}

function matchQuestionStart(text: string): { number: number; rest: string } | null {
  const withKeyword = /^quest[aã]o\s*0*(\d{1,3})\s*[.)\-–—:]?\s*(.*)$/i.exec(text);
  const withPunctuation = /^0*(\d{1,3})\s*[.)\-–—:]\s*(.*)$/i.exec(text);
  const match = withKeyword ?? withPunctuation;
  if (!match) return null;
  const number = Number(match[1]);
  if (!Number.isInteger(number) || number < 1 || number > MAX_QUESTION_NUMBER) return null;
  return { number, rest: cleanLine(match[2] ?? "") };
}

function matchAlternative(text: string): { key: string; text: string } | null {
  const parenthesized = /^\(([A-Ea-e])\)\s*(.*)$/.exec(text);
  const punctuated = /^([A-Ea-e])\s*[.)\-–—:]\s*(.*)$/.exec(text);
  const match = parenthesized ?? punctuated;
  if (!match) return null;
  return { key: match[1]!.toUpperCase(), text: cleanLine(match[2] ?? "") };
}

function nextExpectedKey(alternatives: QuestionAlternative[]): string {
  return String.fromCharCode(65 + alternatives.length);
}

function appendText(current: string, text: string): string {
  if (!current) return text;
  if (/[-–—]$/.test(current)) return `${current}${text}`;
  return `${current} ${text}`;
}

function formulaAssets(statement: string, alternatives: QuestionAlternative[]): ExtractedAsset[] {
  const assets: ExtractedAsset[] = [];
  const texts = [statement, ...alternatives.map((alternative) => alternative.text)];
  if (!texts.some(hasMath)) return assets;
  for (const text of texts) {
    for (const segment of splitMathText(text)) {
      if (segment.type !== "math" || !segment.value) continue;
      assets.push({
        kind: "formula",
        content: segment.display ? `$$${segment.value}$$` : `$${segment.value}$`,
        position: assets.length,
      });
    }
  }
  return assets;
}

/**
 * Converte linhas de texto do PDF em questões.
 * Função pura: não acessa banco, rede ou disco.
 */
export function parseQuestionLines(lines: PdfLine[]): ParseResult {
  const questions: ExtractedQuestion[] = [];
  const gabaritoLines: string[] = [];
  const supportBuffer: string[] = [];
  let supportRange: { from: number; to: number } | null = null;
  let current: (ExtractedQuestion & { sourceY?: number }) | null = null;
  let mode: "statement" | "alternatives" | "resolution" = "statement";
  let inAnswerKey = false;

  const flush = () => {
    if (!current) return;
    const question = current;
    if (!question.statement.trim()) question.issues.push("Enunciado vazio");
    if (question.alternatives.length < 2) question.issues.push("Alternativas incompletas");
    question.assets.push(...formulaAssets(question.statement, question.alternatives));
    questions.push(question);
    current = null;
    mode = "statement";
  };

  for (const line of lines) {
    const text = cleanLine(line.text);
    if (!text) continue;

    if (isAnswerKeyHeader(text)) {
      flush();
      inAnswerKey = true;
      continue;
    }
    if (inAnswerKey) {
      gabaritoLines.push(text);
      continue;
    }

    const rangeHeader = /texto\s+para\s+as\s+quest[oõ]es\s+0*(\d{1,3})\s*(?:a|e|at[eé])\s*0*(\d{1,3})/i.exec(text);
    if (rangeHeader) {
      flush();
      supportRange = { from: Number(rangeHeader[1]), to: Number(rangeHeader[2]) };
      supportBuffer.length = 0;
      continue;
    }

    if (isNoise(text)) continue;

    const start = matchQuestionStart(text);
    if (start) {
      const previous = current as ExtractedQuestion | null;
      const sequential =
        !previous ||
        (previous.number !== null && start.number > previous.number) ||
        (start.number === 1 && (previous.number ?? 0) >= 90);
      if (sequential) {
        flush();

        if (supportBuffer.length && (!supportRange || start.number >= supportRange.from)) {
          const supportText = supportBuffer.join("\n");
          current = {
            number: start.number,
            statement: start.rest,
            alternatives: [],
            supportText,
            sourcePage: line.page,
            sourceY: line.y,
            ocrUsed: false,
            assets: [{ kind: "support_text", content: supportText, page: line.page, position: 0 }],
            issues: [],
          };
          supportBuffer.length = 0;
          if (supportRange && start.number >= supportRange.to) supportRange = null;
        } else {
          current = {
            number: start.number,
            statement: start.rest,
            alternatives: [],
            sourcePage: line.page,
            sourceY: line.y,
            ocrUsed: false,
            assets: [],
            issues: [],
          };
        }
        mode = "statement";
        continue;
      }
    }

    const alternative = matchAlternative(text);
    if (current && alternative) {
      const expected = nextExpectedKey(current.alternatives);
      const existingIndex = current.alternatives.findIndex((item) => item.key === alternative.key);
      if (alternative.key === expected) {
        current.alternatives.push(alternative);
        mode = "alternatives";
        continue;
      }
      if (existingIndex >= 0 && alternative.text) {
        current.alternatives[existingIndex]!.text = appendText(current.alternatives[existingIndex]!.text, alternative.text);
        continue;
      }
      // Alternativa fora de ordem no início da questão: aceita se ainda não há A.
      if (!current.alternatives.length && alternative.key === "A") {
        current.alternatives.push(alternative);
        mode = "alternatives";
        continue;
      }
    }

    if (!current) {
      if (!isNoise(text)) supportBuffer.push(text);
      continue;
    }

    if (/^(resolu[cç][aã]o|coment[aá]rio|explica[cç][aã]o|justificativa)\b/i.test(text)) {
      mode = "resolution";
      const rest = text.replace(/^(resolu[cç][aã]o|coment[aá]rio|explica[cç][aã]o|justificativa)\s*[:\-–—]?\s*/i, "");
      if (rest) current.resolution = appendText(current.resolution ?? "", rest);
      continue;
    }

    if (looksLikeAnswerKeyLine(text) && current.alternatives.length >= 4) {
      flush();
      inAnswerKey = true;
      gabaritoLines.push(text);
      continue;
    }

    if (mode === "resolution") {
      current.resolution = appendText(current.resolution ?? "", text);
      continue;
    }

    if (mode === "alternatives" && current.alternatives.length) {
      const last = current.alternatives[current.alternatives.length - 1]!;
      // Legenda de imagem/tabela costuma vir logo após a última alternativa.
      // Não a concatenamos à alternativa: vira apoio textual e o bitmap original
      // continua sendo preservado separadamente.
      if (current.alternatives.length >= 4 && /^[A-ZÀ-Ú0-9]/.test(text) && !/[,:;]$/.test(last.text)) {
        supportBuffer.push(text);
        continue;
      }
      const looksLikeContinuation = /[a-zà-ú,;:]$/.test(last.text) || /^[a-zà-ú(]/.test(text);
      if (looksLikeContinuation) {
        last.text = appendText(last.text, text);
        continue;
      }
      // Texto longo após as alternativas costuma ser apoio para as próximas questões.
      if (text.length >= 140) {
        supportBuffer.push(text);
        continue;
      }
      last.text = appendText(last.text, text);
      continue;
    }

    current.statement = appendText(current.statement, text);
  }

  flush();

  const gabarito = parseAnswerKey(gabaritoLines.join("\n"));
  for (const question of questions) {
    const answer = question.number !== null ? gabarito.get(question.number) : undefined;
    question.correctOption = answer ?? null;
    if (!answer) question.issues.push("Gabarito não encontrado para esta questão");
  }

  return { questions, gabarito };
}

/** Agrupa itens de `getTextContent()` em linhas legíveis, preservando a ordem. */
export function linesFromTextItems(
  items: Array<{ str?: string; transform?: number[] }>,
  page: number,
): PdfLine[] {
  const lines: PdfLine[] = [];
  for (const item of items) {
    const text = cleanLine(item.str ?? "");
    if (!text) continue;
    const transform = item.transform ?? [];
    const x = Number(transform[4] ?? 0);
    const y = Number(transform[5] ?? 0);
    const previous = lines[lines.length - 1];
    if (previous && previous.page === page && Math.abs(previous.y - y) < 2) {
      previous.text = `${previous.text} ${text}`.trim();
      continue;
    }
    lines.push({ text, page, x, y });
  }
  return lines;
}
