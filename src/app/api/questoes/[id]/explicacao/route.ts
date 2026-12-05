import type { NextRequest } from "next/server";
import { z } from "zod";
import { assertAiAssistantEnabled } from "@/lib/ai/flags";
import { generateGeminiJson } from "@/lib/ai/gemini";
import { consumeRateLimit } from "@/lib/ai/limits";
import { requireCsrf, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { parseAlternatives, explanationSchema } from "@/lib/questions/schemas";

type Ctx = { params: Promise<{ id: string }> };

const responseSchema = z.object({ explanation: z.string().min(1).max(12_000) });

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    assertAiAssistantEnabled();
    requireCsrf(request);
    const user = await requireUser(request);
    const { id } = await params;
    const input = await parseBody(request, explanationSchema);

    const question = await prisma.question.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        statement: true,
        alternatives: true,
        correctOption: true,
        resolution: true,
        explanation: true,
        simpleExplanation: true,
      },
    });
    if (!question || question.status !== "approved") throw new ApiError(404, "Questão não encontrada.");
    if (!question.correctOption) throw new ApiError(409, "Questão sem gabarito revisado.");

    const answered = await prisma.questionProgress.findUnique({
      where: { userId_questionId: { userId: user.id, questionId: id } },
      select: { id: true },
    });
    if (!answered) throw new ApiError(409, "Responda a questão antes de pedir uma explicação.");

    const cached = input.mode === "simplificada" ? question.simpleExplanation : question.explanation;
    if (cached) return json({ explanation: cached, cached: true });

    const rate = consumeRateLimit(user.id);
    if (!rate.ok) {
      throw new ApiError(429, "Cota de IA atingida. Tente novamente mais tarde.", {
        scope: rate.scope,
        retryAfterMs: rate.retryAfterMs,
      });
    }

    const prompt = [
      input.mode === "simplificada"
        ? "Explique esta questão em linguagem simples, como para quem está estudando o conteúdo pela primeira vez."
        : "Explique detalhadamente como resolver esta questão, passo a passo.",
      "Regras:",
      "- Não altere o enunciado nem as alternativas.",
      "- Explique o conceito, o raciocínio e por que a alternativa correta é a correta.",
      "- Seja objetivo e use português do Brasil.",
      "- Responda SOMENTE com JSON no formato {\"explanation\":\"...\"}.",
      "",
      "ENUNCIADO:",
      question.statement.slice(0, 6000),
      "",
      "ALTERNATIVAS:",
      ...parseAlternatives(question.alternatives).map((alternative) => `${alternative.key}) ${alternative.text.slice(0, 1200)}`),
      "",
      `ALTERNATIVA CORRETA: ${question.correctOption}`,
      question.resolution ? `\nRESOLUÇÃO OFICIAL DISPONÍVEL:\n${question.resolution.slice(0, 4000)}` : "",
    ].join("\n");

    let result: z.infer<typeof responseSchema>;
    try {
      result = await generateGeminiJson({
        prompt,
        schema: responseSchema,
        label: "question-explanation",
        temperature: 0.25,
        maxOutputTokens: 2048,
      });
    } catch (error) {
      throw new ApiError(502, `Não foi possível gerar a explicação agora: ${error instanceof Error ? error.message.slice(0, 200) : "erro"}`);
    }

    await prisma.question.update({
      where: { id },
      data: input.mode === "simplificada" ? { simpleExplanation: result.explanation } : { explanation: result.explanation },
    });

    return json({ explanation: result.explanation, cached: false });
  } catch (error) {
    return handleApiError(error);
  }
}
