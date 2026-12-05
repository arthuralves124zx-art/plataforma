export type QuestionAlternative = { key: string; text: string };

export type QuestionAssetKind = "image" | "graph" | "table" | "formula" | "support_text";

export type ExtractedAsset = {
  kind: QuestionAssetKind;
  /** Binário da imagem/gráfico/tabela, quando aplicável. */
  data?: Buffer;
  mimeType?: string;
  /** LaTeX (fórmulas) ou texto de apoio. Nunca substitui a imagem original. */
  content?: string;
  caption?: string;
  page?: number;
  position: number;
  width?: number;
  height?: number;
};

export type ExtractedQuestion = {
  number: number | null;
  statement: string;
  alternatives: QuestionAlternative[];
  resolution?: string;
  supportText?: string;
  /** Alternativa oficial quando o gabarito foi encontrado; nunca inferida. */
  correctOption?: string | null;
  sourcePage?: number;
  /** Y aproximado do início da questão, usado para associar imagens da página. */
  sourceY?: number;
  /** Mantido por compatibilidade com o parser. */
  difficulty?: "facil" | "medio" | "dificil";
  ocrUsed: boolean;
  assets: ExtractedAsset[];
  /** Motivos objetivos para revisão administrativa. Nunca inventa dado. */
  issues: string[];
};

export type ExtractedExam = {
  questions: ExtractedQuestion[];
  gabarito: Map<number, string>;
  pages: number;
  usedOcr: boolean;
};

export type PdfLine = {
  text: string;
  page: number;
  y: number;
  x: number;
};
