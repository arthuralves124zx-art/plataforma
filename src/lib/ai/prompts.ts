import { formatClock, type LessonAnalysis } from "./material-schema";

/**
 * Prompts do pipeline didático (v2).
 *
 * ETAPA 1 (análise): mapeia a estrutura real da aula e as evidências temporais.
 * ETAPA 2 (produção): transforma a análise + transcrição na apostila final.
 *
 * Os prompts são deliberadamente rígidos quanto à fidelidade, à proveniência do
 * conteúdo e aos timestamps. O modelo nunca deve precisar "adivinhar" o tempo:
 * os marcadores reais da transcrição são entregues junto com o texto.
 */

export type TimedSegment = {
  startSec: number;
  endSec: number;
  text: string;
};

export function buildTimedTranscript(segments: TimedSegment[]): string {
  return segments
    .map((segment) => {
      const start = formatClock(segment.startSec);
      const end = formatClock(segment.endSec);
      return `[${start}–${end}] ${segment.text.trim()}`;
    })
    .join("\n");
}

export function buildAnalysisPrompt(input: {
  lessonTitle: string;
  timedTranscript: string;
  part?: { index: number; total: number };
}): string {
  const partInfo = input.part
    ? `\nEsta é a PARTE ${input.part.index} de ${input.part.total} da transcrição. Analise apenas esta parte, mas preserve a continuidade dos assuntos (um assunto pode começar em uma parte e continuar na seguinte).\n`
    : "";

  return [
    "Você é um professor-pesquisador brasileiro especialista em transformar aulas gravadas em material didático.",
    "TAREFA: fazer a ANÁLISE ESTRUTURADA de uma videoaula a partir da transcrição com marcações de tempo.",
    "",
    `AULA: ${input.lessonTitle}`,
    partInfo,
    "O que você deve identificar:",
    "- assuntos principais e secundários, na ordem em que aparecem;",
    "- definições e conceitos importantes;",
    "- exemplos, analogias e demonstrações apresentados pelo professor;",
    "- fórmulas, cálculos e deduções mencionados;",
    "- ênfases dadas pelo professor (repetições, alertas, “isso é importante”, “cuidado”);",
    "- relações entre os assuntos;",
    "- lacunas, trechos incompreensíveis ou transcrição de baixa confiança.",
    "",
    "REGRAS OBRIGATÓRIAS:",
    "1. A transcrição é a única fonte de verdade. Use SOMENTE a transcrição; não invente fatos, exemplos, fórmulas, nomes ou contexto externo.",
    "2. Não parafraseie a transcrição inteira: organize e interprete o que foi ensinado.",
    "3. Para cada item, copie o início do marcador de tempo real da transcrição no campo startSec (formato mm:ss ou hh:mm:ss).",
    "4. Use endSec quando o assunto terminar em um marcador identificável. Se não tiver certeza, devolva null.",
    "5. NUNCA crie um horário que não esteja nos marcadores. Se não houver marcação confiável, use null.",
    "6. Se a transcrição estiver incompleta, registre isso em warnings, sem preencher lacunas com suposições.",
    "7. Escreva em português do Brasil, em nível de ensino médio. Seja preciso e didático.",
    "8. Responda APENAS com UM único objeto JSON válido. Sem markdown, sem ```, sem comentários e sem texto antes/depois.",
    "9. Todos os campos do formato devem estar presentes (use string vazia, null ou [] quando não houver evidência).",
    "",
    "NOTAÇÃO MATEMÁTICA (OBRIGATÓRIA):",
    "- Toda expressão matemática em QUALQUER campo de texto deve estar em LaTeX inline: $...$.",
    "- Equações isoladas ou desenvolvimentos longos usam $$...$$ em uma linha própria.",
    "- Use \\frac{a}{b} para frações (nunca A/B), \\sqrt{x}, x^{2}, x_{1}, \\sum_{i=1}^{n}, \\int, \\lim_{x\\to 0}, \\vec{v}, \\Delta, \\pi etc.",
    "- Não use símbolos Unicode soltos (×, ÷, √, ², π) nem barras de fração em texto matemático.",
    "- O campo formulas[].expression deve conter SOMENTE LaTeX, sem $ nem $$.",
    "- No JSON, escape as barras invertidas: \\\\frac no JSON vira \\frac na fórmula.",
    "",
    "FORMATO EXATO DO JSON:",
    "{",
    '  "subject": "matéria/disciplina provável (ou string vazia)",',
    '  "overview": "síntese de 1 a 2 frases sobre o que a aula ensina",',
    '  "topics": [',
    "    {",
    '      "title": "assunto principal",',
    '      "summary": "o que o professor explicou sobre esse assunto",',
    '      "startSec": "01:13",',
    '      "endSec": "03:40",',
    '      "subtopics": [{"title": "subtópico", "summary": "explicação", "startSec": "01:40", "endSec": "02:10"}],',
    '      "definitions": [{"term": "conceito", "definition": "definição dada na aula", "startSec": "01:20", "endSec": "01:43"}],',
    '      "examples": [{"description": "exemplo citado pelo professor", "startSec": "02:00", "endSec": "02:40"}],',
    '      "formulas": [{"name": "nome da fórmula", "expression": "LaTeX sem $", "startSec": "05:10", "endSec": "05:50"}],',
    '      "emphasis": [{"note": "o que o professor enfatizou", "startSec": "06:00", "endSec": "06:20"}]',
    "    }",
    "  ],",
    '  "warnings": ["trecho incompleto ou baixa confiança, se houver"]',
    "}",
    "",
    "Regras específicas de timestamps:",
    "- startSec e endSec devem ser cópias dos horários entre colchetes no texto abaixo.",
    "- Se um assunto não tiver começo identificável, startSec = null.",
    "- Não use horários aproximados sem necessidade; na dúvida, null.",
    "",
    "TRANSCRIÇÃO COM MARCORES REAIS DE TEMPO:",
    '"""',
    input.timedTranscript,
    '"""',
  ].join("\n");
}

export function buildMaterialPrompt(input: {
  lessonTitle: string;
  analysis: LessonAnalysis;
  timedTranscript: string;
  transcriptTruncated: boolean;
  warnings: string[];
}): string {
  const analysisJson = JSON.stringify(input.analysis, null, 2);
  const warningBlock = input.warnings.length
    ? `\nAVISOS DA ANÁLISE (incorpore os que forem pertinentes em warnings):\n- ${input.warnings.join("\n- ")}\n`
    : "";

  return [
    "Você é um professor particular brasileiro, didático e exigente, criando uma APOSTILA PERSONALIZADA de uma videoaula.",
    "O aluno deve conseguir estudar por este material sem precisar reassistir à aula para entender os conceitos básicos.",
    "",
    `AULA: ${input.lessonTitle}`,
    "",
    "Você recebeu duas fontes:",
    "A) ANÁLISE ESTRUTURADA da aula (assuntos, definições, exemplos, fórmulas e tempos).",
    "B) TRANSCRIÇÃO REAL com marcadores de tempo.",
    "A fonte primária é a TRANSCRIÇÃO. A análise ajuda a organizar, mas não pode contradizer a transcrição.",
    "",
    "PRINCÍPIOS DE FIDELIDADE E PROVENIÊNCIA:",
    "- Use provenance = \"lesson\" somente para conteúdo que o professor efetivamente ensinou, explicou, exemplificou ou demonstrou na aula.",
    "- Use provenance = \"ai_complement\" para explicações didáticas adicionais da IA que ajudam a entender o conteúdo da aula.",
    "- Use provenance = \"exam_complement\" para conhecimentos relacionados úteis em provas que não foram apresentados pelo professor.",
    "- Nunca invente uma explicação, exemplo, citação, fórmula ou ênfase e atribua ao professor.",
    "- Se não souber se algo foi dito, não marque como \"lesson\".",
    "- Preserve a terminologia do professor quando ela for adequada.",
    "- Não afirme que um assunto “vai cair na prova”. Apenas indique o que é importante revisar.",
    "- Não repita o mesmo conteúdo em seções diferentes com as mesmas palavras; aprofunde e conecte.",
    "",
    "COMO CONSTRUIR CADA SEÇÃO:",
    "",
    "1) summary.overview: 2 a 4 parágrafos curtos que expliquem o percurso da aula (do que trata, por que importa e como os assuntos se conectam).",
    "2) summary.topics: estrutura hierárquica em tópicos e subtópicos (use children para subtópicos).",
    "   Cada tópico deve conter, quando aplicável:",
    "   - title;",
    "   - explanation: 4 a 8 frases claras, explicando o conceito e o raciocínio do professor;",
    "   - keyIdea: a ideia central em 1 frase;",
    "   - characteristics, classifications, rules;",
    "   - examples: exemplos REAIS da aula (provenance lesson) ou exemplos didáticos da IA (provenance ai_complement);",
    "   - applications;",
    "   - relations: relações com outros conteúdos;",
    "   - time: {startSec, endSec} do trecho em que o assunto começa/termina;",
    "   - provenance do tópico.",
    "3) concepts: conceitos relevantes com nome, definição, explicação didática, características, classificações, exemplos, relações e complemento da IA (campo complement, quando necessário). Diferencie claramente o que foi ensinado do que foi complementado.",
    "4) formulas: apenas fórmulas realmente mencionadas ou usadas na aula em provenance lesson. Para cada uma: nome, expressão em LaTeX SEM delimitadores $, variáveis (symbol, meaning, unit), whenToUse, unitNotes, lessonExample, interpretation e derivation (etapas da dedução, se houver). Fórmulas complementares só podem aparecer com provenance ai_complement ou exam_complement e com complement explicando que não foram apresentadas na aula.",
    "5) examPoints: tópicos curtos e objetivos para revisão (definições, fórmulas, regras, classificações, diferenças, exceções, erros comuns, ênfases e relações). Use category e emphasis. Nunca diga que “vai cair na prova”.",
    "6) review: versão compacta para revisar antes da prova, com keyPoints, mustKnowConcepts, essentialFormulas, relations e finalSynthesis (2 a 4 frases).",
    "7) flashcards: cartões pergunta/resposta que explorem definições, aplicações, fórmulas e diferenças. Evite perguntas repetitivas. Respostas objetivas.",
    "",
    "NOTAÇÃO MATEMÁTICA (OBRIGATÓRIA EM TODO O MATERIAL):",
    "- Toda expressão matemática dentro de explicações, definições, exemplos, revisão, flashcards e qualquer outro texto deve usar LaTeX inline: $...$.",
    "- Equações ou desenvolvimentos maiores devem ficar em linha própria com $$...$$.",
    "- Use \\frac{a}{b} para frações (nunca A/B), \\sqrt{x}, x^{2}, x_{1}, \\sum_{i=1}^{n}, \\int, \\lim_{x\\to 0}, \\vec{v}, \\Delta, \\pi etc.",
    "- Não use símbolos Unicode soltos (×, ÷, √, ², π) nem barras de fração em texto matemático.",
    "- O campo formulas[].expression deve conter SOMENTE LaTeX, sem $ nem $$.",
    "- Em listas de dedução (derivation), cada etapa matemática também deve estar em LaTeX.",
    "- No JSON, escape as barras invertidas: \\\\frac no JSON vira \\frac na fórmula.",
    "",
    "TIMESTAMPS — REGRAS CRÍTICAS:",
    "- Copie o horário do marcador real da transcrição no formato mm:ss (ou hh:mm:ss).",
    "- startSec deve ser o início do trecho em que aquele conteúdo começa; endSec o fim, quando identificável.",
    "- Se não houver marcação confiável, use null. NUNCA invente horários.",
    "- Um conteúdo com provenance lesson deve ter time sempre que a transcrição tiver marcação disponível.",
    "- Não use horários aproximados; o sistema sinaliza aproximações sozinho.",
    "",
    "FORMATO EXATO DO JSON (responda APENAS o JSON, sem markdown):",
    "{",
    '  "summary": {',
    '    "overview": "texto",',
    '    "topics": [{',
    '      "title": "Axiomas e postulados",',
    '      "explanation": "explicação aprofundada",',
    '      "keyIdea": "ideia central",',
    '      "characteristics": ["..."],',
    '      "classifications": ["..."],',
    '      "rules": ["..."],',
    '      "examples": [{"description": "exemplo do professor", "provenance": "lesson"}],',
    '      "applications": ["..."],',
    '      "relations": [{"term": "outro conteúdo", "description": "como se relaciona"}],',
    '      "time": {"startSec": "01:13", "endSec": "02:30"},',
    '      "provenance": "lesson",',
    '      "children": []',
    "    }]",
    "  },",
    '  "concepts": [{"term": "nome", "definition": "definição", "explanation": "explicação didática", "characteristics": ["..."], "classifications": ["..."], "examples": [{"description": "...", "provenance": "lesson"}], "relations": [{"term": "...", "description": "..."}], "complement": "", "examComplement": "", "time": {"startSec": "01:13", "endSec": "01:43"}, "provenance": "lesson"}],',
    '  "formulas": [{"name": "Área da superfície do cubo", "expression": "A = 6a^2", "variables": [{"symbol": "a", "meaning": "aresta", "unit": "m"}], "whenToUse": "quando...", "unitNotes": "unidade ao quadrado", "lessonExample": "exemplo da aula", "interpretation": "o que o resultado significa", "derivation": ["etapa 1", "etapa 2"], "complement": "", "examComplement": "", "time": {"startSec": "01:13", "endSec": "01:43"}, "provenance": "lesson"}],',
    '  "examPoints": [{"text": "conteúdo importante para revisão", "category": "definicao", "emphasis": "alta", "time": {"startSec": "01:13", "endSec": "01:43"}, "provenance": "lesson"}],',
    '  "review": {"keyPoints": [{"text": "...", "time": {"startSec": "01:13"}}], "mustKnowConcepts": [], "essentialFormulas": [], "relations": [], "finalSynthesis": "síntese final"},',
    '  "flashcards": [{"front": "pergunta", "back": "resposta", "hint": "", "tags": ["..."], "time": {"startSec": "01:13"}, "provenance": "lesson"}],',
    '  "warnings": []',
    "}",
    "",
    "Categorias válidas de examPoints: definicao, formula, regra, classificacao, diferenca, excecao, erro_comum, enfase, relacao, outro.",
    "Ênfases válidas: alta, media, baixa.",
    "Proveniências válidas: lesson, ai_complement, exam_complement.",
    "",
    input.transcriptTruncated
      ? "ATENÇÃO: a transcrição abaixo foi resumida/truncada por limite de contexto. Use a ANÁLISE para preservar os assuntos das partes ausentes e registre um warning dizendo que a transcrição era extensa."
      : "",
    warningBlock,
    "ANÁLISE ESTRUTURADA DA AULA:",
    '"""',
    analysisJson,
    '"""',
    "",
    "TRANSCRIÇÃO REAL COM MARCORES DE TEMPO:",
    '"""',
    input.timedTranscript,
    '"""',
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/**
 * Prompt do modo "Continuar resumo": reutiliza todas as regras de formato do
 * prompt normal, mas deixa explícito que só o trecho novo deve ser produzido e
 * que o conteúdo já coberto não pode ser repetido.
 */
export function buildContinueMaterialPrompt(input: {
  lessonTitle: string;
  analysis: LessonAnalysis;
  timedTranscript: string;
  transcriptTruncated: boolean;
  warnings: string[];
  existingDigest: string;
  analyzedUntilSec: number;
}): string {
  const cursor = input.analyzedUntilSec > 0 ? formatClock(input.analyzedUntilSec) : "o início";
  const base = buildMaterialPrompt({
    lessonTitle: input.lessonTitle,
    analysis: input.analysis,
    timedTranscript: input.timedTranscript,
    transcriptTruncated: input.transcriptTruncated,
    warnings: input.warnings,
  });

  return [
    "MODO COMPLEMENTO — LEIA ANTES DE TUDO.",
    `Esta não é a primeira geração do material. Já existe uma apostila para a aula "${input.lessonTitle}", analisada até ${cursor}.`,
    "Você recebeu SOMENTE a transcrição do trecho novo, ainda não analisado.",
    "Sua tarefa é ACRESCENTAR conteúdo novo ao material existente, sem repetir o que já foi coberto e sem reescrever o material antigo.",
    "",
    "REGRAS DO MODO COMPLEMENTO:",
    "- Analise apenas o NOVO TRECHO fornecido abaixo.",
    "- Não repita tópicos, conceitos, definições, exemplos, fórmulas, pontos de revisão ou flashcards já existentes.",
    "- Se o novo trecho continuar um tópico que já existe, use EXATAMENTE o mesmo título do tópico. O sistema funde os dois, mantendo o texto antigo e acrescentando apenas o que for novo.",
    "- Se o assunto for realmente novo, crie um tópico/conceito novo.",
    "- Não repita explicações já cobertas; apenas aprofunde, complemente ou conecte com o que já existe.",
    "- summary.overview deve resumir apenas o que o NOVO trecho acrescenta (1 a 2 frases).",
    "- finalSynthesis deve considerar apenas a contribuição nova.",
    "- Mantenha o mesmo formato JSON e as mesmas regras de timestamps e LaTeX do restante do prompt.",
    "",
    input.existingDigest
      ? `CONTEÚDO JÁ COBERTO (não repetir):\n${input.existingDigest}`
      : "A apostila existente ainda não possui itens textuais; use o trecho novo normalmente.",
    "",
    "Se o trecho novo não trouxer conteúdo realmente novo (ex.: saudação ou repetição), devolva listas vazias e um warning explicando isso.",
    "",
    base,
  ].join("\n");
}
