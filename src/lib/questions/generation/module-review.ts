import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/http";
import { getModuleForReview, selectModuleReviewQuestions } from "./module-selection";

export type ModuleReviewActivity = Prisma.QuestionActivityGetPayload<{
  include: { subject: true; topic: true; items: true };
}>;

/**
 * Monta a avaliação de fechamento a partir do banco central. Não chama IA.
 * Se não houver questões suficientes, devolve 409 com a disponibilidade para
 * que a UI ofereça gerar novas questões — nunca completa com fáceis nem repete.
 */
export async function createModuleReviewActivity(input: {
  userId: string;
  moduleId: string;
  count: number;
  seed?: number;
}): Promise<ModuleReviewActivity> {
  const module = await getModuleForReview(input.moduleId);
  const selection = await selectModuleReviewQuestions(input);

  if (selection.availability.total === 0) {
    throw new ApiError(
      409,
      `Ainda não há questões de nível médio ou difícil neste módulo. Conclua as videoaulas ou gere novas questões.`,
      { availability: selection.availability, requested: input.count },
    );
  }

  if (selection.selected.length < input.count) {
    throw new ApiError(
      409,
      `Só há ${selection.selected.length} questão(ões) disponível(is) de nível médio ou difícil neste módulo. Você pode gerar mais questões para completar.`,
      { availability: selection.availability, requested: input.count },
    );
  }

  const ids = selection.selected.map((candidate) => candidate.id);
  const questions = await prisma.question.findMany({
    where: { id: { in: ids } },
    include: { topic: { select: { name: true } } },
  });
  const byId = new Map(questions.map((question) => [question.id, question]));

  const items = selection.selected.map((candidate, index) => {
    const question = byId.get(candidate.id);
    if (!question || !question.correctOption) {
      throw new ApiError(409, "Uma das questões selecionadas não está mais disponível. Tente novamente.");
    }
    return {
      position: index + 1,
      questionId: question.id,
      statement: question.statement,
      alternatives: question.alternatives,
      correctOption: question.correctOption,
      explanation: question.explanation ?? "",
      reasoning: question.resolution ?? "",
      topicName: question.topic?.name ?? candidate.topicName,
    };
  });

  const activity = await prisma.questionActivity.create({
    data: {
      userId: input.userId,
      subjectId: module.subjectId,
      moduleId: module.id,
      kind: "module_review",
      title: `Fechamento · ${module.name}`,
      difficulty: "misto",
      status: "ready",
      provider: "bank",
      model: "module-selection-v1",
      items: { create: items },
    },
    include: {
      subject: true,
      topic: true,
      items: { orderBy: { position: "asc" } },
    },
  });

  return activity;
}
