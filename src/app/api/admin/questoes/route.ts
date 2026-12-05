import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError, json } from "@/lib/http";
import { serializeQuestion } from "@/lib/questions/schemas";

function intParam(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const url = new URL(request.url);
    const page = intParam(url.searchParams.get("page"), 1, 1, 100_000);
    const pageSize = intParam(url.searchParams.get("pageSize"), 20, 1, 50);
    const where: Prisma.QuestionWhereInput = {};

    const status = url.searchParams.get("status");
    if (status) where.status = status;
    const institutionId = url.searchParams.get("institutionId");
    if (institutionId) where.institutionId = institutionId;
    const subjectId = url.searchParams.get("subjectId");
    if (subjectId) where.subjectId = subjectId;
    const year = Number(url.searchParams.get("year"));
    if (Number.isInteger(year) && year >= 1998) where.year = year;
    const difficulty = url.searchParams.get("difficulty");
    if (difficulty) where.difficulty = difficulty;
    if (url.searchParams.get("needsReview") === "1") where.needsReview = true;
    const examId = url.searchParams.get("examId");
    if (examId) where.examId = examId;

    const topicId = url.searchParams.get("topicId");
    if (topicId) {
      const children = await prisma.questionTopic.findMany({ where: { parentId: topicId }, select: { id: true } });
      where.topicId = { in: [topicId, ...children.map((child) => child.id)] };
    }

    const search = url.searchParams.get("q")?.trim();
    if (search) where.statement = { contains: search };

    const [total, questions] = await prisma.$transaction([
      prisma.question.count({ where }),
      prisma.question.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          subject: { select: { id: true, name: true, slug: true, accent: true } },
          topic: { select: { id: true, name: true, slug: true, parentId: true } },
          institution: { select: { id: true, name: true, slug: true } },
          exam: { select: { id: true, name: true, year: true } },
          _count: { select: { assets: true, attempts: true } },
        },
      }),
    ]);

    return json({
      total,
      page,
      pageSize,
      questions: questions.map((question) => serializeQuestion(question)),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
