import type { QuestionDifficulty } from "./types";

/**
 * Prompt da geração de questões a partir do conteúdo real de uma aula
 * concluída (ou do material consolidado de um módulo, quando o aluno pede para
 * completar a cobertura). Nunca usa conteúdo externo à fonte.
 */

export type QuestionSourceMaterial = {
  /** "lesson" = aula concluída; "module" = material consolidado do módulo. */
  mode: "lesson" | "module";
  subjectName: string;
  moduleName: string;
  lessonTitle: string;
  transcriptText: string;
  summaryOverview: string;
  summaryTopics: Array<{ title: string; keyIdea: string; explanation: string }>;
  concepts: Array<{ term: string; definition: string }>;
  formulas: Array<{ name: string; expression: string; whenToUse: string }>;
  examPoints: string[];
  /** Assuntos já conhecidos na taxonomia/materiais, para reutilizar os nomes. */
  knownTopics: string[];
  /** No modo módulo: assuntos com pouca cobertura no banco. */
  coverageGaps?: Array<{ topic: string; count: number }>;
  count: number;
};

const DIFFICULTY_RULE = [
  "Priorize questões de nível MÉDIO e DIFÍCIL. Não gere questões fáceis de memorização.",
  "Nível médio: 2 a 3 passos, aplicação e interpretação, distratores plausíveis.",
  "Nível difícil: 4 ou mais passos, análise/síntese, cálculo com unidades e distratores muito próximos.",
].join(" ");

function clip(value: string, max: number): string {
  const text = value.trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max).trim()}…`;
}

function listOrNone(items: string[]): string {
  const clean = items.map((item) => item.trim()).filter(Boolean);
  return clean.length ? clean.map((item) => `- ${item}`).join("\n") : "- (não informado)";
}

function buildSourceBlock(input: QuestionSourceMaterial): string {
  const topics = input.summaryTopics
    .slice(0, 30)
    .map((topic) => `- ${topic.title}: ${topic.keyIdea || topic.explanation}`)
    .join("\n");
  const concepts = input.concepts
    .slice(0, 40)
    .map((concept) => `- ${concept.term}: ${concept.definition}`)
    .join("\n");
  const formulas = input.formulas
    .slice(0, 24)
    .map((formula) => `- ${formula.name}: ${formula.expression}${formula.whenToUse ? ` — ${formula.whenToUse}` : ""}`)
    .join("\n");

  return [
    `MATÉRIA: ${input.subjectName}`,
    `MÓDULO: ${input.moduleName}`,
    `${input.mode === "lesson" ? "AULA" : "CONTEÚDO DO MÓDULO"}: ${input.lessonTitle}`,
    "",
    "RESUMO GERAL:",
    clip(input.summaryOverview, 4_000) || "(não informado)",
    "",
    "TÓPICOS DO RESUMO:",
    topics || "- (não informado)",
    "",
    "CONCEITOS:",
    concepts || "- (não informado)",
    "",
    "FÓRMULAS E REGRAS:",
    formulas || "- (não informado)",
    "",
    "PONTOS IMPORTANTES PARA PROVA:",
    listOrNone(input.examPoints.slice(0, 40)),
    "",
    "TRANSCRIÇÃO DA AULA (fonte principal):",
    clip(input.transcriptText, 14_000) || "(transcrição indisponível; use apenas o material acima)",
  ].join("\n");
}

function buildOutputBlock(input: QuestionSourceMaterial, difficulties: QuestionDifficulty[]): string {
  return [
    "SAÍDA",
    "Responda SOMENTE com um JSON válido, sem cercas de código e sem comentários, no formato:",
    `{"questions":[{"statement":"enunciado","alternatives":[{"key":"A","text":"..."},{"key":"B","text":"..."},{"key":"C","text":"..."},{"key":"D","text":"..."},{"key":"E","text":"..."}],"correctOption":"B","explanation":"por que a correta está certa e as demais erradas","resolution":"passo a passo objetivo","topic":"assunto","subtopic":"subassunto ou vazio","difficulty":"medio"}]}`,
    "",
    `Gere exatamente ${input.count} questão(ões). Use somente dificuldades: ${difficulties.join(", ")}.`,
    "Não repita questões nem use o mesmo enunciado com números diferentes.",
  ].join("\n");
}

export function buildSourceQuestionPrompt(input: QuestionSourceMaterial): string {
  const difficulties: QuestionDifficulty[] = input.count >= 4 ? ["medio", "dificil"] : ["medio", "dificil"];
  const topicHint =
    input.mode === "lesson"
      ? "Escolha o campo `topic` preferencialmente entre os assuntos já conhecidos abaixo. Se o conteúdo da aula realmente exigir um assunto novo, use um nome curto e específico."
      : "Distribua as questões entre os assuntos do módulo, priorizando os que têm menos questões no banco. Use nomes de assuntos já conhecidos quando possível.";

  return [
    `Você é um professor de ${input.subjectName} que elabora questões inéditas a partir do conteúdo efetivamente estudado.`,
    "",
    `TAREFA: criar ${input.count} questão(ões) sobre ${input.mode === "lesson" ? "a aula" : "o módulo"} indicado abaixo.`,
    "",
    "REGRA DE FONTE (obrigatória)",
    "- Use exclusivamente o conteúdo da fonte fornecida como referência silenciosa: transcrição, resumo, conceitos, fórmulas e exemplos.",
    "- A questão deve avaliar o CONTEÚDO (conceito, cálculo, interpretação), nunca a aula em si.",
    "- Nunca mencione a aula, o professor, o vídeo, a transcrição, o resumo ou o material — nem no enunciado, nem nas alternativas, nem na explicação, nem na resolução.",
    "- Não use expressões como 'segundo a aula', 'na aula', 'o professor destacou', 'conforme o vídeo' ou 'de acordo com o resumo'.",
    "- O enunciado deve ser autossuficiente: quem não assistiu à aula precisa conseguir resolver apenas com os dados apresentados.",
    "- Não invente fatos, definições, fórmulas ou exemplos que não apareçam na fonte.",
    "- Se a fonte não sustentar uma questão de qualidade, elabore menos questões em vez de inventar.",
    "- Preserve fórmulas matemáticas em LaTeX: `$...$` para inline e `$$...$$` para bloco.",
    "- Valide cálculos e unidades antes de indicar o gabarito.",
    "",
    "REGRA DE DIFICULDADE",
    DIFFICULTY_RULE,
    "",
    "FORMATO OBRIGATÓRIO",
    "- Enunciado e alternativas tratam somente da matéria; nunca pergunte o que a aula, o professor ou o material disse.",
    "- Enunciado completo e 5 alternativas, exatamente A, B, C, D e E.",
    "- Apenas uma alternativa correta; as outras quatro devem ser incorretas e plausíveis.",
    "- Varie a posição do gabarito entre A, B, C, D e E ao longo do lote; não concentre as corretas na mesma letra.",
    "- `explanation`: justifique a correta e aponte o erro das demais.",
    "- `resolution`: passo a passo objetivo da resolução (pode ser curto em questões conceituais).",
    "- `topic`: assunto principal; `subtopic`: subassunto quando aplicável.",
    "- `difficulty`: facil, medio ou dificil (priorize medio/dificil).",
    "- Escreva TODO o conteúdo (enunciado, alternativas, explicação e resolução) em português do Brasil. Nunca responda em inglês.",
    "- Sem ambiguidade e sem 'todas as alternativas anteriores'.",
    "- As questões são inéditas: não afirme que foram retiradas de provas oficiais.",
    "",
    "ASSUNTOS CONHECIDOS",
    listOrNone(input.knownTopics.slice(0, 60)),
    topicHint,
    ...(input.mode === "module" && input.coverageGaps?.length
      ? [
          "",
          "LACUNAS DE COBERTURA (priorize estes assuntos)",
          input.coverageGaps
            .slice(0, 20)
            .map((gap) => `- ${gap.topic}: ${gap.count} questão(ões) no banco`)
            .join("\n"),
        ]
      : []),
    "",
    "FONTE",
    buildSourceBlock(input),
    "",
    buildOutputBlock(input, difficulties),
  ].join("\n");
}
