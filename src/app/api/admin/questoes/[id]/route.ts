import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { questionSourceHash } from "@/lib/questions/hash";
import { normalizeAlternatives, parseAlternatives, questionUpdateSchema, serializeQuestion } from "@/lib/questions/schemas";
import { deleteQuestionFile } from "@/lib/questions/storage";

type Ctx = { params: Promise<{ id: string }> };

const questionInclude = {
  subject: { select: { id: true, name: true, slug: true, accent: true } },
  topic: { select: { id: true, name: true, slug: true, parentId: true } },
  institution: { select: { id: true, name: true, slug: true } },
  exam: { select: { id: true, name: true, year: true } },
  assets: true,
  _count: { select: { attempts: true, progress: true } },
} satisfies Prisma.QuestionInclude;

export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    await requireAdmin(request);
    const { id } = await params;
    const question = await prisma.question.findUnique({ where: { id }, include: questionInclude });
    if (!question) throw new ApiError(404, "Questão não encontrada.");
    return json({ question: serializeQuestion(question) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    const admin = await requireAdmin(request);
    const { id } = await params;
    const input = await parseBody(request, questionUpdateSchema);
    const current = await prisma.question.findUnique({ where: { id } });
    if (!current) throw new ApiError(404, "Questão não encontrada.");

    const statement = input.statement ?? current.statement;
    const alternatives = input.alternatives
      ? normalizeAlternatives(input.alternatives)
      : parseAlternatives(current.alternatives);
    if (alternatives.length < 2) throw new ApiError(400, "A questão precisa ter ao menos duas alternativas.");
    if (new Set(alternatives.map((alternative) => alternative.key)).size !== alternatives.length) {
      throw new ApiError(400, "Há alternativas com a mesma letra.");
    }

    const correctOption = input.correctOption === undefined ? current.correctOption : input.correctOption;
    if (correctOption && !alternatives.some((alternative) => alternative.key === correctOption)) {
      throw new ApiError(400, "A alternativa correta não existe entre as alternativas informadas.");
    }

    let subjectId = input.subjectId === undefined ? current.subjectId : input.subjectId;
    let topicId = input.topicId === undefined ? current.topicId : input.topicId;
    if (topicId) {
      const topic = await prisma.questionTopic.findUnique({ where: { id: topicId }, select: { subjectId: true } });
      if (!topic) throw new ApiError(400, "Assunto inválido.");
      if (subjectId && topic.subjectId !== subjectId) throw new ApiError(400, "O assunto não pertence à matéria selecionada.");
      if (!subjectId) subjectId = topic.subjectId;
    }

    const status = input.status ?? current.status;
    const needsReview = input.needsReview ?? (status === "approved" ? false : current.needsReview);
    const reviewReason = input.reviewReason === undefined ? (status === "approved" ? null : current.reviewReason) : input.reviewReason;

    if (status === "approved") {
      if (!correctOption) throw new ApiError(400, "Informe o gabarito antes de aprovar a questão.");
      if (!subjectId) throw new ApiError(400, "Classifique a matéria antes de aprovar a questão.");
    }

    const contentChanged = Boolean(input.statement !== undefined || input.alternatives !== undefined);
    const sourceHash = contentChanged
      ? questionSourceHash(statement, alternatives)
      : current.sourceHash;

    const data: Prisma.QuestionUpdateInput = {
      statement,
      alternatives: JSON.stringify(alternatives),
      correctOption,
      sourceHash,
      status,
      needsReview,
      reviewReason,
      ...(input.resolution !== undefined ? { resolution: input.resolution } : {}),
      ...(input.explanation !== undefined ? { explanation: input.explanation } : {}),
      ...(input.difficulty !== undefined ? { difficulty: input.difficulty } : {}),
      ...(input.year !== undefined ? { year: input.year } : {}),
      ...(input.originalNumber !== undefined ? { originalNumber: input.originalNumber } : {}),
      subject: subjectId ? { connect: { id: subjectId } } : { disconnect: true },
      topic: topicId ? { connect: { id: topicId } } : { disconnect: true },
      ...(input.institutionId !== undefined
        ? { institution: input.institutionId ? { connect: { id: input.institutionId } } : { disconnect: true } }
        : {}),
      ...(input.examId !== undefined
        ? { exam: input.examId ? { connect: { id: input.examId } } : { disconnect: true } }
        : {}),
    };

    let question;
    try {
      question = await prisma.question.update({ where: { id }, data, include: questionInclude });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") {
        throw new ApiError(409, "Já existe uma questão com este enunciado e alternativas.");
      }
      throw error;
    }

    return json({ question: serializeQuestion(question) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const { id } = await params;
    const question = await prisma.question.findUnique({ where: { id }, include: { assets: true } });
    if (!question) throw new ApiError(404, "Questão não encontrada.");
    await prisma.question.delete({ where: { id } });
    await Promise.all(
      question.assets
        .map((asset) => asset.storageKey)
        .filter((key): key is string => Boolean(key))
        .map((key) => deleteQuestionFile(key).catch(() => undefined)),
    );
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
