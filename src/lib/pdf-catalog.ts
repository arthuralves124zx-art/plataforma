/** Classificação dos PDFs de apoio importados do Telegram. */

export type PdfCategory = "material" | "exercises" | "deepening";

export const PDF_CATEGORY_LABELS: Record<PdfCategory, string> = {
  material: "Material",
  exercises: "Exercícios",
  deepening: "Exercícios de aprofundamento",
};

/** Comparação tolerante a acentos e caixa, compatível com os títulos do Telegram. */
export function normalizePdfText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
}

/**
 * Legenda padrão: `<tema>: <tipo>`. O tipo pode trazer um sufixo entre
 * parênteses, ex.: "MATERIAL (APROFUNDAMENTO I)". A categoria é definida pela
 * palavra inicial, para não deslocar esse material para aprofundamento.
 */
export function parsePdfCaption(caption: string): { title: string; label: string; category: PdfCategory } {
  const firstLine = caption.split("\n")[0]?.trim() || "";
  const separator = firstLine.lastIndexOf(":");
  const title = (separator >= 0 ? firstLine.slice(0, separator) : firstLine).trim() || "Materiais";
  const label = (separator >= 0 ? firstLine.slice(separator + 1) : firstLine).trim() || "Material";
  const key = normalizePdfText(label);

  let category: PdfCategory;
  if (key.startsWith("MATERIAL") || key.startsWith("MATERIAIS")) category = "material";
  else if (key.startsWith("APROFUNDAMENTO") || key.startsWith("EXERCICIOS DE APROFUNDAMENTO")) category = "deepening";
  else category = "exercises";

  return { title, label, category };
}

/** Evita repetir o nome do módulo como subtema quando a legenda usa esse nome. */
export function displayPdfTitle(title: string, moduleName: string): string | null {
  return normalizePdfText(title) === normalizePdfText(moduleName) ? null : title;
}
