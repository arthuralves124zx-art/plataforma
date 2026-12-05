import type { Prisma } from "@prisma/client";
import { parseAlternatives } from "@/lib/questions/schemas";
import type {
  ActivityDetail,
  ActivityDifficulty,
  ActivityKind,
  ActivityStatus,
  ActivitySummary,
  ActivityTopic,
  WeakTopic,
} from "./types";

export type {
  ActivityDetail,
  ActivityDifficulty,
  ActivityItemView,
  ActivityKind,
  ActivityListResponse,
  ActivityStatus,
  ActivitySubject,
  ActivitySummary,
  ActivityTopic,
  WeakTopic,
} from "./types";

type ActivitySummaryRow = Prisma.QuestionActivityGetPayload<{
  include: {
    subject: { select: { id: true; name: true; accent: true } };
    topic: { select: { id: true; name: true } };
    _count: { select: { items: true } };
  };
}>;

type ActivityDetailRow = Prisma.QuestionActivityGetPayload<{
  include: {
    subject: { select: { id: true; name: true; accent: true } };
    topic: { select: { id: true; name: true } };
    items: true;
  };
}>;

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function topicFrom(row: { topic: { id: string; name: string } | null }): ActivityTopic | null {
  return row.topic ? { id: row.topic.id, name: row.topic.name } : null;
}

export function serializeActivitySummary(row: ActivitySummaryRow): ActivitySummary {
  return {
    id: row.id,
    kind: (row.kind === "module_review" ? "module_review" : "generated") as ActivityKind,
    title: row.title ?? null,
    subject: { id: row.subject.id, name: row.subject.name, accent: row.subject.accent },
    topic: topicFrom(row),
    difficulty: row.difficulty as ActivityDifficulty,
    status: row.status as ActivityStatus,
    questionCount: row._count.items,
    answeredCount: row.answeredCount,
    correctCount: row.correctCount,
    scorePercent: row.scorePercent,
    createdAt: row.createdAt.toISOString(),
    completedAt: iso(row.completedAt),
  };
}

function weakTopics(items: Array<{ topicName: string; correct: boolean | null }>): WeakTopic[] {
  const map = new Map<string, { errors: number; total: number }>();
  for (const item of items) {
    const bucket = map.get(item.topicName) ?? { errors: 0, total: 0 };
    bucket.total += 1;
    if (item.correct === false) bucket.errors += 1;
    map.set(item.topicName, bucket);
  }
  return Array.from(map.entries())
    .map(([topic, bucket]) => ({ topic, ...bucket }))
    .filter((bucket) => bucket.errors > 0)
    .sort((left, right) => right.errors - left.errors || right.total - left.total)
    .slice(0, 6);
}

export function serializeActivityDetail(row: ActivityDetailRow, includeAnswers: boolean): ActivityDetail {
  const items = row.items
    .slice()
    .sort((left, right) => left.position - right.position);
  const answeredCount = items.filter((item) => item.selectedOption).length;
  const correctCount = items.filter((item) => item.correct === true).length;

  return {
    id: row.id,
    kind: (row.kind === "module_review" ? "module_review" : "generated") as ActivityKind,
    title: row.title ?? null,
    subject: { id: row.subject.id, name: row.subject.name, accent: row.subject.accent },
    topic: topicFrom(row),
    difficulty: row.difficulty as ActivityDifficulty,
    status: row.status as ActivityStatus,
    questionCount: items.length,
    answeredCount: row.status === "completed" ? row.answeredCount : answeredCount,
    correctCount: row.status === "completed" ? row.correctCount : correctCount,
    scorePercent: row.status === "completed" ? row.scorePercent : 0,
    createdAt: row.createdAt.toISOString(),
    completedAt: iso(row.completedAt),
    items: items.map((item) => ({
      id: item.id,
      position: item.position,
      statement: item.statement,
      alternatives: parseAlternatives(item.alternatives),
      topicName: item.topicName,
      selectedOption: item.selectedOption,
      ...(includeAnswers
        ? {
            correct: item.correct,
            correctOption: item.correctOption,
            explanation: item.explanation,
            reasoning: item.reasoning,
          }
        : {}),
    })),
    weakTopics: includeAnswers
      ? weakTopics(items.map((item) => ({ topicName: item.topicName, correct: item.correct })))
      : [],
  };
}
