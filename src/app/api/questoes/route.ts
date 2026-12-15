import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError, json } from "@/lib/http";
import {
  DEFAULT_QUESTION_ORDER,
  buildStudentQuestionWhere,
  listOrderedQuestionKeys,
  parseQuestionSort,
} from "@/lib/questions/student-query";

function intParam(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function questionListSelect(userId: string) {
  return {
    id: true,
    statement: true,
    year: true,
    originalNumber: true,
    difficulty: true,
    origin: true,
    subject: { select: { id: true, name: true, slug: true, accent: true } },
    topic: { select: { id: true, name: true, parentId: true } },
    institution: { select: { id: true, name: true } },
    exam: { select: { id: true, name: true, year: true } },
    assets: { orderBy: { position: "asc" } },
    _count: { select: { assets: true } },
    progress: { where: { userId }, select: { correct: true, attemptCount: true, lastAt: true } },
    favorites: { where: { userId }, select: { id: true } },
  } satisfies Prisma.QuestionSelect;
}

type QuestionListRow = Prisma.QuestionGetPayload<{ select: ReturnType<typeof questionListSelect> }>;

function serializeRow(question: QuestionListRow) {
  return {
    ...question,
    progress: question.progress[0] ?? null,
    favorited: question.favorites.length > 0,
    favorites: undefined,
  };
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const page = intParam(url.searchParams.get("page"), 1, 1, 100_000);
    const pageSize = intParam(url.searchParams.get("pageSize"), 12, 1, 50);
    const sort = parseQuestionSort(url.searchParams.get("sort"));
    const where = await buildStudentQuestionWhere(user.id, url.searchParams);
    const select = questionListSelect(user.id);
    const skip = (page - 1) * pageSize;

    let total: number;
    let questions: QuestionListRow[];

    if (sort === "padrao") {
      [total, questions] = await prisma.$transaction([
        prisma.question.count({ where }),
        prisma.question.findMany({
          where,
          orderBy: DEFAULT_QUESTION_ORDER,
          skip,
          take: pageSize,
          select,
        }),
      ]);
    } else {
      const keys = await listOrderedQuestionKeys(where, sort);
      total = keys.length;
      const pageIds = keys.slice(skip, skip + pageSize).map((key) => key.id);
      const rows = pageIds.length
        ? await prisma.question.findMany({ where: { id: { in: pageIds } }, select })
        : [];
      const byId = new Map(rows.map((row) => [row.id, row]));
      questions = pageIds
        .map((id) => byId.get(id))
        .filter((row): row is QuestionListRow => Boolean(row));
    }

    return json({
      total,
      page,
      pageSize,
      questions: questions.map(serializeRow),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
