/**
 * Frentes didáticas usadas no catálogo.
 *
 * Guardamos apenas o código (`F1`, `F2`, `F3`) no banco; rótulos e descrições
 * variam por matéria e ficam aqui, sem depender de servidor ou banco.
 */

export const FRONT_CODES = ["F1", "F2", "F3"] as const;
export type FrontCode = (typeof FRONT_CODES)[number];

type FrontCopy = { label: string; description: string };
type ModuleLike = {
  front?: string | null;
  sortOrder?: number;
  name: string;
  subject?: { name?: string };
  subjectName?: string;
};

const COPY: Record<string, Record<FrontCode, FrontCopy>> = {
  Física: {
    F1: {
      label: "Frente 1 · Mecânica",
      description: "Movimento e forças: cinemática, dinâmica, estática e hidrostática. Base para todo o restante da física.",
    },
    F2: {
      label: "Frente 2 · Termologia e Ondulatória",
      description: "Calor e termodinâmica, óptica geométrica, ondulatória e acústica.",
    },
    F3: {
      label: "Frente 3 · Eletricidade e Magnetismo",
      description: "Cargas, circuitos e campos magnéticos, incluindo relatividade e física quântica nos cursos mais completos.",
    },
  },
  Matemática: {
    F1: {
      label: "Frente 1 · Aritmética e Álgebra Básica",
      description: "Números, operações fundamentais, equações de primeiro e segundo grau e funções básicas.",
    },
    F2: {
      label: "Frente 2 · Geometria e Trigonometria",
      description: "Geometria plana e espacial e as funções trigonométricas essenciais para a física.",
    },
    F3: {
      label: "Frente 3 · Análise e Estatística",
      description: "Funções mais complexas, matrizes, determinantes, geometria analítica, combinatória, probabilidade e estatística.",
    },
  },
  Biologia: {
    F1: {
      label: "Frente 1 · Citologia e Bioquímica",
      description: "Estrutura e funcionamento das células, moléculas da vida e metabolismo energético. Base para genética, fisiologia e ecologia.",
    },
    F2: {
      label: "Frente 2 · Genética, Evolução e Diversidade",
      description: "Transmissão e expressão dos genes, evolução, classificação dos seres vivos e diversidade vegetal.",
    },
    F3: {
      label: "Frente 3 · Fisiologia, Saúde e Ambiente",
      description: "Sistemas do corpo humano, principais doenças e relações ecológicas e ambientais.",
    },
  },
  Química: {
    F1: {
      label: "Frente 1 · Química Geral e Atomística",
      description: "Matéria, misturas, estrutura atômica, tabela periódica e ligações químicas.",
    },
    F2: {
      label: "Frente 2 · Transformações e Cálculos Químicos",
      description: "Reações, estequiometria, química inorgânica e físico-química.",
    },
    F3: {
      label: "Frente 3 · Orgânica, Nuclear e Revisão",
      description: "Compostos de carbono, radioatividade e revisão avançada para prova.",
    },
  },
  História: {
    F1: {
      label: "Frente 1 · História do Brasil",
      description: "Formação, colônia, império e república: os principais processos da história brasileira.",
    },
    F2: {
      label: "Frente 2 · História Geral e Contemporânea",
      description: "Grandes transformações mundiais, com foco no século XX, nas guerras e nas revoluções.",
    },
    F3: {
      label: "Frente 3 · Revisão e Estratégia",
      description: "Aulas de revisão e método para organizar o conteúdo e resolver questões.",
    },
  },
  Linguagens: {
    F1: {
      label: "Frente 1 · Língua, Texto e Interpretação",
      description: "Funções da linguagem, figuras de linguagem, coesão, progressão temática e leitura.",
    },
    F2: {
      label: "Frente 2 · Mídia, Cultura e Arte",
      description: "Anúncios, crítica social, movimentos artísticos e literários e leitura crítica da cultura.",
    },
    F3: {
      label: "Frente 3 · Revisão e ENEM",
      description: "Revisão integrada e preparação específica para a prova de Linguagens do ENEM.",
    },
  },
  Redação: {
    F1: {
      label: "Frente 1 · Fundamentos da Redação",
      description: "Estrutura dissertativo-argumentativa, repertório, tese e argumentação: a base do texto nota 1000.",
    },
    F2: {
      label: "Frente 2 · Prática e Aperfeiçoamento",
      description: "Treino guiado, correção de desvios e estratégias para ganhar repertório e consistência.",
    },
    F3: {
      label: "Frente 3 · Cursos Completos e Revisão",
      description: "Cursos completos de turmas anteriores e revisão final para consolidar o repertório.",
    },
  },
};

export function normalizeFront(front?: string | null): FrontCode {
  return front === "F2" || front === "F3" ? front : "F1";
}

export function frontLabel(subjectName: string, front?: string | null): string {
  const code = normalizeFront(front);
  return COPY[subjectName]?.[code]?.label ?? `Frente ${code.slice(1)}`;
}

export function frontDescription(subjectName: string, front?: string | null): string {
  const code = normalizeFront(front);
  return COPY[subjectName]?.[code]?.description ?? "";
}

export function groupByFront<T extends ModuleLike>(
  modules: T[],
  subjectName?: string,
): Array<{ code: FrontCode; label: string; description: string; modules: T[] }> {
  const inferredName = subjectName ?? modules[0]?.subject?.name ?? modules[0]?.subjectName ?? "";
  return FRONT_CODES.map((code) => {
    const list = modules
      .filter((module) => normalizeFront(module.front) === code)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, "pt-BR"));
    return {
      code,
      label: frontLabel(inferredName, code),
      description: frontDescription(inferredName, code),
      modules: list,
    };
  }).filter((group) => group.modules.length > 0);
}
