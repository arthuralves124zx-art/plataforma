/**
 * Detecção conservadora de instituição e ano.
 *
 * Só devolve algo quando há evidência textual clara (nome da instituição e um
 * ano plausível, de preferência no nome do arquivo). Caso contrário devolve
 * `null` e a questão/prova fica marcada para revisão — nunca chutamos.
 */

export const KNOWN_INSTITUTIONS = [
  { name: "ENEM", slug: "enem", pattern: /\bENEM\b/i },
  { name: "UNESP", slug: "unesp", pattern: /\bUNESP\b/i },
  { name: "FUVEST", slug: "fuvest", pattern: /\bFUVEST\b/i },
  { name: "UNICAMP", slug: "unicamp", pattern: /\bUNICAMP\b/i },
  { name: "UERJ", slug: "uerj", pattern: /\bUERJ\b/i },
  { name: "UNIFESP", slug: "unifesp", pattern: /\bUNIFESP\b/i },
] as const;

export type ExamMetadata = {
  institutionSlug: string | null;
  institutionName: string | null;
  year: number | null;
  examName: string | null;
};

const MIN_YEAR = 1998;

function plausibleYear(value: number): boolean {
  return Number.isInteger(value) && value >= MIN_YEAR && value <= new Date().getFullYear() + 1;
}

export function detectInstitution(text: string) {
  for (const institution of KNOWN_INSTITUTIONS) {
    if (institution.pattern.test(text)) return institution;
  }
  return null;
}

/**
 * Procura o ano mais próximo da menção à instituição. Se houver anos
 * conflitantes sem contexto, não decide.
 */
export function detectYear(text: string, institutionName: string | null): number | null {
  const years = Array.from(text.matchAll(/\b(19\d{2}|20\d{2})\b/g))
    .map((match) => Number(match[1]))
    .filter(plausibleYear);
  if (!years.length) return null;

  const unique = Array.from(new Set(years));
  if (unique.length === 1) return unique[0]!;

  if (institutionName) {
    const anchored = new RegExp(`${institutionName}[^\\n]{0,80}?\\b(19\\d{2}|20\\d{2})\\b`, "i").exec(text);
    if (anchored) {
      const year = Number(anchored[1]);
      if (plausibleYear(year)) return year;
    }
  }

  // Vários anos no documento (ex.: questões históricas): sem âncora, não chuta.
  return null;
}

export function detectExamMetadata(fileName: string, text: string): ExamMetadata {
  // Nomes de arquivo costumam usar "_" e "-", que quebram \b em volta da sigla.
  const normalizedFileName = fileName.replace(/[^a-z0-9]+/gi, " ");
  const fromName = detectInstitution(normalizedFileName);
  const fromText = detectInstitution(text.slice(0, 4000));
  const institution = fromName ?? fromText;
  const year = detectYear(normalizedFileName, institution?.name ?? null) ?? detectYear(text.slice(0, 4000), institution?.name ?? null);

  return {
    institutionSlug: institution?.slug ?? null,
    institutionName: institution?.name ?? null,
    year,
    examName: institution && year ? `${institution.name} ${year}` : institution?.name ?? null,
  };
}
