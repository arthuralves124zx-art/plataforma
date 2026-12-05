import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError, json } from "@/lib/http";

type Bucket = { correct: number; total: number };

function add(bucket: Bucket | undefined, correct: boolean): Bucket {
  const current = bucket ?? { correct: 0, total: 0 };
  current.total += 1;
  if (correct) current.correct += 1;
  return current;
}

function percent(bucket: Bucket | undefined): number {
  if (!bucket || bucket.total === 0) return 0;
  return Math.round((bucket.correct / bucket.total) * 100);
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);

    const [progress, attempts] = await Promise.all([
      prisma.questionProgress.findMany({
        where: { userId: user.id },
        include: {
          question: {
            select: {
              subjectId: true,
              topicId: true,
              difficulty: true,
              subject: { select: { id: true, name: true, accent: true } },
              topic: { select: { id: true, name: true, parentId: true } },
            },
          },
        },
      }),
      prisma.questionAttempt.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: "desc" },
        take: 1200,
        select: {
          id: true,
          correct: true,
          selectedOption: true,
          createdAt: true,
          question: {
            select: {
              id: true,
              statement: true,
              year: true,
              subject: { select: { name: true } },
              topic: { select: { name: true } },
            },
          },
        },
      }),
    ]);

    const total = progress.length;
    const correct = progress.filter((item) => item.correct).length;
    const bySubject = new Map<string, { id: string; name: string; accent: string | null; correct: number; total: number }>();
    const byTopic = new Map<string, { id: string; name: string; correct: number; total: number }>();
    const byDifficulty = new Map<string, Bucket>();

    for (const item of progress) {
      const subject = item.question.subject;
      if (subject) {
        const bucket = bySubject.get(subject.id) ?? { id: subject.id, name: subject.name, accent: subject.accent, correct: 0, total: 0 };
        bucket.total += 1;
        if (item.correct) bucket.correct += 1;
        bySubject.set(subject.id, bucket);
      }
      const topic = item.question.topic;
      if (topic) {
        const bucket = byTopic.get(topic.id) ?? { id: topic.id, name: topic.name, correct: 0, total: 0 };
        bucket.total += 1;
        if (item.correct) bucket.correct += 1;
        byTopic.set(topic.id, bucket);
      }
      byDifficulty.set(item.question.difficulty, add(byDifficulty.get(item.question.difficulty), item.correct));
    }

    const evolutionMap = new Map<string, Bucket>();
    for (const attempt of attempts) {
      evolutionMap.set(monthKey(attempt.createdAt), add(evolutionMap.get(monthKey(attempt.createdAt)), attempt.correct));
    }
    const evolution = Array.from(evolutionMap.entries())
      .sort(([left], [right]) => left.localeCompare(right))
      .slice(-8)
      .map(([month, bucket]) => ({ month, ...bucket, percent: percent(bucket) }));

    const subjects = Array.from(bySubject.values())
      .map((bucket) => ({ ...bucket, percent: percent(bucket) }))
      .sort((left, right) => left.percent - right.percent);
    const topics = Array.from(byTopic.values())
      .map((bucket) => ({ ...bucket, percent: percent(bucket) }))
      .sort((left, right) => left.percent - right.percent);

    return json({
      totals: {
        resolved: total,
        correct,
        wrong: total - correct,
        percent: percent({ correct, total }),
        attempts: attempts.length,
      },
      byDifficulty: Array.from(byDifficulty.entries()).map(([difficulty, bucket]) => ({ difficulty, ...bucket, percent: percent(bucket) })),
      subjects,
      topics,
      evolution,
      history: attempts.slice(0, 30).map((attempt) => ({
        id: attempt.id,
        correct: attempt.correct,
        selectedOption: attempt.selectedOption,
        createdAt: attempt.createdAt,
        question: attempt.question,
      })),
      recommendations: topics.filter((topic) => topic.total >= 1 && topic.percent < 60).slice(0, 6),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
