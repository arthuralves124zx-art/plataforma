import type { QuestionDifficulty, QuestionProvider } from "./types";

const DIFFICULTY_LABEL: Record<QuestionDifficulty, string> = {
  facil: "fácil",
  medio: "médio",
  dificil: "difícil",
};

const DIFFICULTY_RUBRIC: Record<QuestionDifficulty, string> = {
  facil:
    "1 passo direto; memorização/reconhecimento de conceito; contexto direto; cálculo simples ou nenhum; distratores obviamente errados; tempo estimado de até 1 minuto.",
  medio:
    "2 a 3 passos; aplicação/compreensão; interpretação moderada; cálculo intermediário; distratores plausíveis; tempo estimado de 1 a 3 minutos.",
  dificil:
    "4 ou mais passos; análise/síntese/transferência; contexto denso, incomum ou interdisciplinar; cálculo extenso com unidades e aproximações; distratores muito próximos; tempo estimado acima de 3 minutos.",
};

export type QuestionPromptInput = {
  subjectName: string;
  subjectSlug: string;
  topicName: string | null;
  topicNames: string[];
  difficulty: QuestionDifficulty;
  count: number;
  provider: QuestionProvider;
};

/**
 * Prompt único para os dois provedores. Pede uma chamada só (sem reparo
 * automático) e inclui a rubrica de dificuldade usada pela Luminn.
 */
const EXACT_SUBJECTS = new Set(["matematica", "fisica", "calculo"]);

export function buildQuestionPrompt(input: QuestionPromptInput): string {
  const isExact = EXACT_SUBJECTS.has(input.subjectSlug);
  const isCalculus = input.subjectSlug === "calculo";
  const topicLine = input.topicName
    ? `Assunto obrigatório: ${input.topicName}.`
    : `Assunto: escolha assuntos relacionados a ${input.subjectName} dentro da lista fornecida.`;
  const topicList = input.topicNames.length
    ? `Assuntos disponíveis na taxonomia (use nomes desta lista): ${input.topicNames.join("; ")}.`
    : "";

  return [
    `Você é um professor brasileiro experiente em ${input.subjectName} e elabora questões inéditas para estudantes do ensino médio e pré-vestibular.`,
    "",
    "TAREFA",
    `Crie exatamente ${input.count} questão(ões) original(is) de ${input.subjectName}, no nível ${DIFFICULTY_LABEL[input.difficulty]}.`,
    `Matéria: ${input.subjectName}.`,
    topicLine,
    topicList,
    "",
    "REGRA DE DIFICULDADE (o nível precisa ser real, não apenas um enunciado mais longo):",
    DIFFICULTY_RUBRIC[input.difficulty],
    "",
    "FORMATO OBRIGATÓRIO",
    "- Cada questão deve ter enunciado completo e 5 alternativas, exatamente A, B, C, D e E.",
    "- Apenas uma alternativa correta; as outras quatro devem ser incorretas, mas plausíveis.",
    "- A resposta correta não pode ser óbvia por eliminação gramatical ou por tamanho.",
    "- Não use 'todas as alternativas anteriores' nem 'nenhuma das alternativas'.",
    "- Não afirme que a questão foi retirada de uma prova oficial; são questões inéditas.",
    "- Escreva TODO o conteúdo (enunciado, alternativas e explicação) em português do Brasil, com clareza e sem ambiguidade.",
    "- É proibido responder em inglês ou em qualquer outro idioma, mesmo que o assunto tenha termos estrangeiros.",
    "",
    "EXPLICAÇÕES",
    "- `explanation`: por que a alternativa correta está certa e por que as demais estão erradas.",
    "- NÃO inclua passo a passo de resolução nem o campo `reasoning`; a resolução detalhada será gerada sob demanda, somente se o aluno pedir.",
    "",
  ]
    .concat(
      isExact
        ? [
            "MATEMÁTICA/FÍSICA/CÁLCULO",
            "- Use LaTeX para fórmulas: `$...$` para inline e `$$...$$` para bloco.",
            "- Garanta que os cálculos estejam corretos e que as unidades façam sentido.",
            "- Antes de responder, recalcule e confirme que a alternativa indicada em `correctOption` corresponde ao resultado.",
            "- Se não conseguir garantir a coerência dos cálculos, elabore outro enunciado em vez de entregar uma questão duvidosa.",
            "",
          ]
        : [],
    )
    .concat(
      isCalculus
        ? [
            "CÁLCULO — PROFUNDIDADE",
            "- Exija raciocínio explícito: hipóteses, domínio, continuidade, limites, derivadas e integrais quando pertinentes.",
            "- Não proponha aplicação cega de fórmula; peça interpretação, justificativa ou escolha de método.",
            "- Prefira questões que exijam mais de uma etapa e justificativa matemática, não apenas substituição de valores.",
            "",
          ]
        : [],
    )
    .concat([
      "SAÍDA",
      "Responda SOMENTE com um JSON válido, sem cercas de código e sem comentários, no formato:",
      `{"questions":[{"statement":"enunciado","alternatives":[{"key":"A","text":"..."},{"key":"B","text":"..."},{"key":"C","text":"..."},{"key":"D","text":"..."},{"key":"E","text":"..."}],"correctOption":"B","explanation":"...","topic":"assunto"}]}`,
      "",
      `Gere exatamente ${input.count} item(ns) no array. Não repita questões.`,
    ])
    .join("\n");
}

export type ReasoningPromptInput = {
  subjectName: string;
  statement: string;
  alternatives: Array<{ key: string; text: string }>;
  correctOption: string;
  explanation: string;
};

/** Prompt usado apenas quando o aluno pede a resolução passo a passo. */
export function buildReasoningPrompt(input: ReasoningPromptInput): string {
  return [
    `Explique passo a passo como resolver a questão de ${input.subjectName}.`,
    "",
    "Regras:",
    "- Não altere o enunciado nem as alternativas.",
    "- Mostre o desenvolvimento dos cálculos, com unidades de medida, quando houver.",
    "- Use LaTeX para fórmulas: `$...$` para inline e `$$...$$` para bloco.",
    "- Seja objetivo, em português do Brasil.",
    "- Se a explicação já fornecida estiver correta, complemente-a com o desenvolvimento.",
    "- Responda SOMENTE com JSON no formato {\"reasoning\":\"...\"}, sem cercas de código.",
    "",
    "ENUNCIADO:",
    input.statement.slice(0, 6000),
    "",
    "ALTERNATIVAS:",
    ...input.alternatives.map((alternative) => `${alternative.key}) ${alternative.text.slice(0, 1200)}`),
    "",
    `GABARITO: ${input.correctOption}`,
    input.explanation ? `\nEXPLICAÇÃO JÁ FORNECIDA:\n${input.explanation.slice(0, 4000)}` : "",
  ].join("\n");
}
