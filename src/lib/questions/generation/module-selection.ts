import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/http";
import type { QuestionDifficulty } from "./types";

/**
 * Seleção inteligente de questões para fechamento de módulo.
 *
 * Tudo é calculado localmente no banco: a IA nunca é chamada para escolher
 * questões que já existem. A seleção considera dificuldade, qualidade,
 * cobertura por assunto, diversidade e o histórico do aluno.
 */

type CandidateDifficulty = Exclude<QuestionDifficulty, "facil">;

export type ModuleReviewCandidate = {
  id: string;
  topicId: string | null;
  topicName: string;
  subtopic: string | null;
  difficulty: CandidateDifficulty;
  qualityScore: number;
  statement: string;
  lessonId: string | null;
};

export type ModuleAvailability = {
  moduleId: string;
  moduleName: string;
  subjectId: string;
  subjectName: string;
  total: number;
  byDifficulty: Record<CandidateDifficulty, number>;
  byTopic: Array<{ topicId: string | null; topic: string; count: number }>;
};

export type ModuleSelection = {
  selected: ModuleReviewCandidate[];
  availability: ModuleAvailability;
  requested: number;
};

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenSet(value: string): Set<string> {
  return new Set(
    normalize(value)
      .split(" ")
      .filter((token) => token.length >= 4),
  );
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (!left.size || !right.size) return 0;
  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection += 1;
  return intersection / (left.size + right.size - intersection);
}

function stableHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

function buildAvailability(
  module: { id: string; name: string; subjectId: string; subject: { name: string } },
  candidates: ModuleReviewCandidate[],
): ModuleAvailability {
  const byDifficulty: Record<CandidateDifficulty, number> = { medio: 0, dificil: 0 };
  const topics = new Map<string, { topicId: string | null; topic: string; count: number }>();

  for (const candidate of candidates) {
    byDifficulty[candidate.difficulty] += 1;
    const key = candidate.topicId ?? `name:${candidate.topicName}`;
    const bucket = topics.get(key) ?? { topicId: candidate.topicId, topic: candidate.topicName, count: 0 };
    bucket.count += 1;
    topics.set(key, bucket);
  }

  return {
    moduleId: module.id,
    moduleName: module.name,
    subjectId: module.subjectId,
    subjectName: module.subject.name,
    total: candidates.length,
    byDifficulty,
    byTopic: Array.from(topics.values()).sort((left, right) => right.count - left.count),
  };
}

/**
 * Balanceia a quantidade entre médio e difícil sem concentrar em um só nível.
 * Se um nível não tiver questões suficientes, o outro completa o restante.
 */
function difficultyTargets(availability: ModuleAvailability, count: number): Record<CandidateDifficulty, number> {
  const { medio, dificil } = availability.byDifficulty;
  let targetDificil = Math.min(dificil, Math.ceil(count / 2));
  let targetMedio = Math.min(medio, count - targetDificil);

  if (targetMedio < count - targetDificil) {
    targetDificil = Math.min(dificil, count - targetMedio);
  }

  return { medio: targetMedio, dificil: targetDificil };
}

async function weakTopicsFor(userId: string): Promise<Set<string>> {
  const rows = await prisma.questionProgress.findMany({
    where: { userId, correct: false, question: { topicId: { not: null } } },
    select: { question: { select: { topicId: true } } },
    orderBy: { lastAt: "desc" },
    take: 300,
  });
  return new Set(rows.map((row) => row.question.topicId).filter((id): id is string => Boolean(id)));
}

export async function getModuleForReview(moduleId: string) {
  const module = await prisma.module.findUnique({
    where: { id: moduleId },
    select: {
      id: true,
      name: true,
      subjectId: true,
      subject: { select: { id: true, name: true, slug: true, accent: true } },
    },
  });
  if (!module) throw new ApiError(404, "Módulo não encontrado.");
  return module;
}

async function loadCandidates(moduleId: string): Promise<ModuleReviewCandidate[]> {
  const rows = await prisma.question.findMany({
    where: {
      moduleId,
      status: "approved",
      difficulty: { in: ["medio", "dificil"] },
      correctOption: { not: null },
    },
    select: {
      id: true,
      topicId: true,
      subtopic: true,
      difficulty: true,
      qualityScore: true,
      statement: true,
      lessonId: true,
      topic: { select: { name: true } },
    },
    orderBy: [{ qualityScore: "desc" }, { createdAt: "desc" }],
    take: 600,
  });

  return rows.map((row) => ({
    id: row.id,
    topicId: row.topicId,
    topicName: row.topic?.name ?? row.subtopic ?? "Assunto geral",
    subtopic: row.subtopic,
    difficulty: row.difficulty === "dificil" ? "dificil" : "medio",
    qualityScore: row.qualityScore,
    statement: row.statement,
    lessonId: row.lessonId,
  }));
}

export async function getModuleAvailability(moduleId: string): Promise<ModuleAvailability> {
  const module = await getModuleForReview(moduleId);
  const candidates = await loadCandidates(moduleId);
  return buildAvailability(module, candidates);
}

/**
 * Seleciona até `count` questões. Nunca completa com questões fáceis, nunca
 * repete a mesma questão e tenta cobrir o maior número possível de assuntos.
 */
export async function selectModuleReviewQuestions(input: {
  moduleId: string;
  userId: string;
  count: number;
  seed?: number;
}): Promise<ModuleSelection> {
  const module = await getModuleForReview(input.moduleId);
  const [candidates, weakTopics] = await Promise.all([
    loadCandidates(input.moduleId),
    weakTopicsFor(input.userId),
  ]);
  const availability = buildAvailability(module, candidates);
  const seed = input.seed ?? 1;

  if (!candidates.length) {
    return { selected: [], availability, requested: input.count };
  }

  const targets = difficultyTargets(availability, input.count);
  const tokens = new Map(candidates.map((candidate) => [candidate.id, tokenSet(candidate.statement)]));
  const score = new Map(
    candidates.map((candidate) => {
      const weakBoost = candidate.topicId && weakTopics.has(candidate.topicId) ? 22 : 0;
      const jitter = stableHash(`${candidate.id}:${seed}`) * 8;
      return [candidate.id, candidate.qualityScore + weakBoost + jitter];
    }),
  );

  const ordered = candidates.slice().sort((left, right) => {
    const difference = (score.get(right.id) ?? 0) - (score.get(left.id) ?? 0);
    return difference || left.id.localeCompare(right.id);
  });

  const selected: ModuleReviewCandidate[] = [];
  const selectedIds = new Set<string>();
  const pickedByDifficulty: Record<CandidateDifficulty, number> = { medio: 0, dificil: 0 };
  const pickedByTopic = new Map<string, number>();

  const topicKey = (candidate: ModuleReviewCandidate) => candidate.topicId ?? `name:${candidate.topicName}`;
  const topicCount = availability.byTopic.length || 1;
  const baseCap = Math.max(1, Math.ceil(input.count / topicCount));

  const tryPick = (
    candidate: ModuleReviewCandidate,
    options: { cap: number; respectDifficultyTarget: boolean; similarityLimit: number },
  ): boolean => {
    if (selectedIds.has(candidate.id)) return false;
    if (options.respectDifficultyTarget && pickedByDifficulty[candidate.difficulty] >= targets[candidate.difficulty]) {
      return false;
    }
    if ((pickedByTopic.get(topicKey(candidate)) ?? 0) >= options.cap) return false;

    const candidateTokens = tokens.get(candidate.id);
    if (candidateTokens) {
      for (const picked of selected) {
        const pickedTokens = tokens.get(picked.id);
        if (pickedTokens && jaccard(candidateTokens, pickedTokens) >= options.similarityLimit) return false;
      }
    }

    selected.push(candidate);
    selectedIds.add(candidate.id);
    pickedByDifficulty[candidate.difficulty] += 1;
    pickedByTopic.set(topicKey(candidate), (pickedByTopic.get(topicKey(candidate)) ?? 0) + 1);
    return true;
  };

  // Passadas com limite de cobertura crescente e diversidade rígida.
  for (const cap of [baseCap, baseCap + 1, baseCap + 2]) {
    for (const candidate of ordered) {
      if (selected.length >= input.count) break;
      tryPick(candidate, { cap, respectDifficultyTarget: true, similarityLimit: 0.72 });
    }
    if (selected.length >= input.count) break;
  }

  // Se ainda faltar, relaxa a diversidade e o equilíbrio entre dificuldades,
  // mas nunca a regra de não repetir questão nem a de só usar médio/difícil.
  for (const candidate of ordered) {
    if (selected.length >= input.count) break;
    // Último recurso: preenche o restante mesmo com enunciados parecidos, mas
    // nunca repete a mesma questão (sourceHash é único no banco).
    tryPick(candidate, {
      cap: Number.POSITIVE_INFINITY,
      respectDifficultyTarget: false,
      similarityLimit: 1.01,
    });
  }

  // Ordem final estável e levemente embaralhada para não repetir a mesma prova.
  const finalSelected = selected
    .slice()
    .sort(
      (left, right) =>
        stableHash(`${left.id}:order:${seed}`) - stableHash(`${right.id}:order:${seed}`),
    );

  return { selected: finalSelected, availability, requested: input.count };
}

export function difficultyMixLabel(counts: Record<CandidateDifficulty, number>): string {
  const parts: string[] = [];
  if (counts.medio) parts.push(`${counts.medio} média(s)`);
  if (counts.dificil) parts.push(`${counts.dificil} difícil(eis)`);
  return parts.join(" · ");
}
