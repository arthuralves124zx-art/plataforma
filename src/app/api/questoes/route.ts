import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError, json } from "@/lib/http";

function intParam(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const page = intParam(url.searchParams.get("page"), 1, 1, 100_000);
    const pageSize = intParam(url.searchParams.get("pageSize"), 12, 1, 50);
    const where: Prisma.QuestionWhereInput = { status: "approved" };

    const institutionId = url.searchParams.get("institutionId");
    if (institutionId) where.institutionId = institutionId;
    const subjectId = url.searchParams.get("subjectId");
    if (subjectId) where.subjectId = subjectId;
    const year = Number(url.searchParams.get("year"));
    if (Number.isInteger(year) && year >= 1998) where.year = year;
    const difficulty = url.searchParams.get("difficulty");
    if (difficulty) where.difficulty = difficulty;

    const topicId = url.searchParams.get("topicId");
    if (topicId) {
      const children = await prisma.questionTopic.findMany({ where: { parentId: topicId }, select: { id: true } });
      where.topicId = { in: [topicId, ...children.map((child) => child.id)] };
    }

    const search = url.searchParams.get("q")?.trim();
    if (search) where.statement = { contains: search };

    if (url.searchParams.get("favoritas") === "1") {
      where.favorites = { some: { userId: user.id } };
    }

    const resolved = url.searchParams.get("resolvidas");
    if (resolved === "sim") where.progress = { some: { userId: user.id } };
    if (resolved === "nao") where.progress = { none: { userId: user.id } };

    const result = url.searchParams.get("resultado");
    if (result === "acertos") where.progress = { some: { userId: user.id, correct: true } };
    if (result === "erros") where.progress = { some: { userId: user.id, correct: false } };

    const [total, questions] = await prisma.$transaction([
      prisma.question.count({ where }),
      prisma.question.findMany({
        where,
        orderBy: [{ year: "desc" }, { createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          statement: true,
          year: true,
          originalNumber: true,
          difficulty: true,
          subject: { select: { id: true, name: true, slug: true, accent: true } },
          topic: { select: { id: true, name: true, parentId: true } },
          institution: { select: { id: true, name: true } },
          exam: { select: { id: true, name: true, year: true } },
          _count: { select: { assets: true } },
          progress: { where: { userId: user.id }, select: { correct: true, attemptCount: true, lastAt: true } },
          favorites: { where: { userId: user.id }, select: { id: true } },
        },
      }),
    ]);

    return json({
      total,
      page,
      pageSize,
      questions: questions.map((question) => ({
        ...question,
        progress: question.progress[0] ?? null,
        favorited: question.favorites.length > 0,
        favorites: undefined,
      })),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
