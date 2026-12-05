const LETTERS = new Set(["A", "B", "C", "D", "E"]);

/**
 * Extrai pares número → alternativa de um texto de gabarito.
 * Só aceita A–E e números de questão plausíveis (1–300). Não infere nada.
 */
export function parseAnswerKey(text: string): Map<number, string> {
  const answers = new Map<number, string>();
  const normalized = text.replace(/\u00a0/g, " ").replace(/\r/g, "\n");

  const pair = /(?:^|[\s;|,])0*(\d{1,3})\s*[-–—:.)]?\s*([A-Ea-e])(?=$|[\s;|,])/g;
  let match: RegExpExecArray | null;
  while ((match = pair.exec(normalized)) !== null) {
    const number = Number(match[1]);
    const letter = match[2]!.toUpperCase();
    if (number >= 1 && number <= 300 && LETTERS.has(letter)) answers.set(number, letter);
  }

  // Formato compacto ("1A2B3C") usado em alguns gabaritos em tabela.
  if (answers.size < 2) {
    const compact = /(?:^|[\s;|,])0*(\d{1,3})([A-Ea-e])(?=$|[\s;|,])/g;
    while ((match = compact.exec(normalized)) !== null) {
      const number = Number(match[1]);
      const letter = match[2]!.toUpperCase();
      if (number >= 1 && number <= 300 && LETTERS.has(letter)) answers.set(number, letter);
    }
  }

  return answers;
}

export function isAnswerKeyHeader(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned || cleaned.length > 90) return false;
  return /\b(gabarito|gabaritos|respostas|answer\s*key|chave\s*de\s*respostas)\b/i.test(cleaned);
}

/** Indica se uma linha parece pertencer a uma tabela de gabarito (não ao enunciado). */
export function looksLikeAnswerKeyLine(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return false;
  const pairs = cleaned.match(/(?:^|\s)0?\d{1,3}\s*[-–—:.)]?\s*[A-Ea-e](?=\s|$)/g);
  return (pairs?.length ?? 0) >= 2;
}
