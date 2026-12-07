import type { Prisma } from "@prisma/client";
import { prisma } from "../db";

/**
 * Origens gravadas pelo fluxo interno da plataforma (geração por IA a partir de
 * aulas/módulos e eventuais questões criadas manualmente). Tudo o que estiver
 * fora desta lista veio de uma fonte externa (importação de prova em PDF etc.).
 */
export const PLATFORM_ORIGINS = ["lesson", "module", "manual"] as const;

export type QuestionOriginFilter = "todas" | "plataforma" | "externa";

/** Ordenações expostas no Banco de Questões. */
export type QuestionSort = "padrao" | "dificuldade_asc" | "dificuldade_desc";

/**
 * Escala semântica explícita de dificuldade. Não usamos a ordem alfabética da
 * string (`dificil` < `facil` < `medio`), que inverteria a leitura pedagógica.
 */
export const DIFFICULTY_RANK: Record<string, number> = { facil: 0, medio: 1, dificil: 2 };

export function parseQuestionOrigin(value: string | null): QuestionOriginFilter {
  return value === "plataforma" || value === "externa" ? value : "todas";
}

export function parseQuestionSort(value: string | null): QuestionSort {
  return value === "dificuldade_asc" || value === "dificuldade_desc" ? value : "padrao";
}

export function difficultyRank(value: string): number {
  return DIFFICULTY_RANK[value] ?? DIFFICULTY_RANK.medio!;
}

/** `where` parcial para o filtro de origem (plataforma x externa). */
export function originWhere(origin: QuestionOriginFilter): Prisma.QuestionWhereInput {
  if (origin === "plataforma") return { origin: { in: [...PLATFORM_ORIGINS] } };
  if (origin === "externa") return { origin: { notIn: [...PLATFORM_ORIGINS] } };
  return {};
}

/** Ordenação padrão do banco (mais recentes primeiro), com desempate estável. */
export const DEFAULT_QUESTION_ORDER: Prisma.QuestionOrderByWithRelationInput[] = [
  { year: "desc" },
  { createdAt: "desc" },
  { id: "desc" },
];

export type QuestionOrderKey = {
  id: string;
  difficulty: string;
  year: number | null;
  createdAt: Date;
};

/** Comparador único usado pela listagem e pela navegação "próxima questão". */
export function compareQuestionKeys(a: QuestionOrderKey, b: QuestionOrderKey, sort: QuestionSort): number {
  if (sort === "dificuldade_asc" || sort === "dificuldade_desc") {
    const direction = sort === "dificuldade_asc" ? 1 : -1;
    const delta = difficultyRank(a.difficulty) - difficultyRank(b.difficulty);
    if (delta !== 0) return delta * direction;
  }

  const yearA = a.year ?? Number.NEGATIVE_INFINITY;
  const yearB = b.year ?? Number.NEGATIVE_INFINITY;
  if (yearA !== yearB) return yearB - yearA;

  const created = b.createdAt.getTime() - a.createdAt.getTime();
  if (created !== 0) return created;

  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * Monta o `where` do Banco de Questões do aluno. Centralizado para que a
 * listagem (`GET /api/questoes`) e a navegação (`GET /api/questoes/proxima`)
 * respeitem exatamente os mesmos filtros.
 */
export async function buildStudentQuestionWhere(
  userId: string,
  params: URLSearchParams,
): Promise<Prisma.QuestionWhereInput> {
  const where: Prisma.QuestionWhereInput = { status: "approved" };

  const institutionId = params.get("institutionId");
  if (institutionId) where.institutionId = institutionId;
  const subjectId = params.get("subjectId");
  if (subjectId) where.subjectId = subjectId;
  const year = Number(params.get("year"));
  if (Number.isInteger(year) && year >= 1998) where.year = year;
  const difficulty = params.get("difficulty");
  if (difficulty) where.difficulty = difficulty;

  const topicId = params.get("topicId");
  if (topicId) {
    const children = await prisma.questionTopic.findMany({ where: { parentId: topicId }, select: { id: true } });
    where.topicId = { in: [topicId, ...children.map((child) => child.id)] };
  }

  const search = params.get("q")?.trim();
  if (search) where.statement = { contains: search };

  if (params.get("favoritas") === "1") {
    where.favorites = { some: { userId } };
  }

  const resolved = params.get("resolvidas");
  if (resolved === "sim") where.progress = { some: { userId } };
  if (resolved === "nao") where.progress = { none: { userId } };

  const result = params.get("resultado");
  if (result === "acertos") where.progress = { some: { userId, correct: true } };
  if (result === "erros") where.progress = { some: { userId, correct: false } };

  Object.assign(where, originWhere(parseQuestionOrigin(params.get("origem"))));

  return where;
}

/**
 * Chaves de ordenação de todas as questões filtradas. Usado apenas quando a
 * ordenação exige a escala semântica de dificuldade (o Prisma não ordena por
 * CASE sem SQL bruto); a listagem padrão continua paginando direto no banco.
 */
export async function listOrderedQuestionKeys(
  where: Prisma.QuestionWhereInput,
  sort: QuestionSort,
): Promise<QuestionOrderKey[]> {
  const rows = await prisma.question.findMany({
    where,
    select: { id: true, difficulty: true, year: true, createdAt: true },
  });
  return rows.sort((a, b) => compareQuestionKeys(a, b, sort));
}

/** IDs de todas as questões filtradas, na ordem exata exibida ao aluno. */
export async function listOrderedQuestionIds(
  where: Prisma.QuestionWhereInput,
  sort: QuestionSort,
): Promise<string[]> {
  if (sort === "padrao") {
    const rows = await prisma.question.findMany({
      where,
      orderBy: DEFAULT_QUESTION_ORDER,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }
  return (await listOrderedQuestionKeys(where, sort)).map((row) => row.id);
}
