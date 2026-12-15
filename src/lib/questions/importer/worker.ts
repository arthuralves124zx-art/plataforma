import { randomUUID } from "node:crypto";
import type { QuestionImportJob } from "@prisma/client";
import { consumeRateLimit } from "@/lib/ai/limits";
import { prisma } from "@/lib/db";
import { aiAssistantEnabled } from "@/lib/env";
import { ApiError } from "@/lib/http";
import { logger } from "@/lib/logger";
import { classifyQuestion, loadQuestionTaxonomy } from "../classify";
import { fileSourceHash, questionSourceHash } from "../hash";
import { detectExamMetadata } from "../metadata";
import { extractExamPdf } from "../pdf";
import { readQuestionFile, saveQuestionFile } from "../storage";
import { withTimeout } from "../timeout";
import type { ExtractedAsset, QuestionAlternative } from "../types";

const globalForQuestions = globalThis as unknown as {
  questionImportTimer?: NodeJS.Timeout;
  questionImportBusy?: boolean;
};

const AI_RATE_KEY = "question-classify:system";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500);
}

function parseAlternatives(value: string): QuestionAlternative[] {
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.key === "string" && typeof item.text === "string")
      .map((item) => ({ key: item.key, text: item.text }));
  } catch {
    return [];
  }
}

async function isCancelled(jobId: string): Promise<boolean> {
  const job = await prisma.questionImportJob.findUnique({ where: { id: jobId }, select: { cancelRequested: true } });
  return Boolean(job?.cancelRequested);
}

async function finishCancelled(jobId: string) {
  await prisma.questionImportItem.updateMany({
    where: { jobId, status: "pending" },
    data: { status: "cancelled" },
  });
  await prisma.questionImportJob.update({
    where: { id: jobId },
    data: { status: "cancelled", phase: "done", currentItem: null },
  });
}

async function ensureInstitutionAndExam(job: QuestionImportJob, file: Buffer, textSample: string) {
  const metadata = detectExamMetadata(job.fileName, textSample);
  const institution = metadata.institutionSlug
    ? await prisma.institution.findUnique({ where: { slug: metadata.institutionSlug } })
    : null;

  let exam = null;
  if (institution && metadata.year) {
    const name = metadata.examName ?? `${institution.name} ${metadata.year}`;
    exam = await prisma.exam.findFirst({
      where: { institutionId: institution.id, year: metadata.year, name },
    });
    if (!exam) {
      try {
        exam = await prisma.exam.create({
          data: {
            institutionId: institution.id,
            name,
            year: metadata.year,
            sourceFileName: job.fileName,
            sourceStorageKey: job.sourceStorageKey,
            sourceSize: job.sourceSize,
            sourceHash: fileSourceHash(file),
          },
        });
      } catch {
        exam = await prisma.exam.findFirst({ where: { institutionId: institution.id, year: metadata.year, name } });
      }
    }
  }

  return { metadata, institution, exam };
}

async function saveQuestionAssets(assets: ExtractedAsset[]) {
  const rows: Array<{
    kind: string;
    storageKey?: string;
    mimeType?: string;
    content?: string;
    caption?: string;
    page?: number;
    position: number;
    width?: number;
    height?: number;
  }> = [];

  for (const asset of assets) {
    if (asset.data) {
      const extension = asset.mimeType === "image/png" ? "png" : "bin";
      const key = `assets/${randomUUID()}.${extension}`;
      await saveQuestionFile(key, asset.data);
      rows.push({
        kind: asset.kind,
        storageKey: key,
        mimeType: asset.mimeType ?? "image/png",
        page: asset.page,
        position: asset.position,
        width: asset.width,
        height: asset.height,
      });
      continue;
    }
    if (asset.content) {
      rows.push({
        kind: asset.kind,
        content: asset.content,
        caption: asset.caption,
        page: asset.page,
        position: asset.position,
      });
    }
  }

  return rows;
}

async function processQuestionImport(jobId: string) {
  const job = await prisma.questionImportJob.findUnique({ where: { id: jobId } });
  if (!job) return;

  await prisma.questionImportJob.update({
    where: { id: jobId },
    data: { status: "running", phase: "extract", error: null, currentItem: "Lendo PDF" },
  });

  try {
    const source = await readQuestionFile(job.sourceStorageKey);
    const gabaritoBuffer = job.gabaritoStorageKey ? await readQuestionFile(job.gabaritoStorageKey) : null;
    const extracted = await withTimeout(
      extractExamPdf(source, {
        gabaritoBuffer,
        onProgress: (page, total) => {
          void prisma.questionImportJob
            .update({ where: { id: jobId }, data: { currentItem: `Lendo página ${page} de ${total}` } })
            .catch(() => undefined);
        },
      }),
      Number(process.env.QUESTION_EXTRACT_TIMEOUT_MS ?? 600_000),
      "Extração do PDF",
    );
    if (!extracted.questions.length) {
      throw new Error("Nenhuma questão foi identificada no PDF. O arquivo pode estar protegido, escaneado sem OCR disponível ou fora do formato esperado.");
    }

    if (await isCancelled(jobId)) return finishCancelled(jobId);

    const textSample = extracted.questions
      .slice(0, 40)
      .map((question) => question.statement)
      .join("\n")
      .slice(0, 8000);
    const { metadata, institution, exam } = await ensureInstitutionAndExam(job, source, textSample);

    await prisma.questionImportJob.update({
      where: { id: jobId },
      data: {
        total: extracted.questions.length,
        institutionId: institution?.id ?? null,
        examId: exam?.id ?? null,
        phase: "extract",
        currentItem: `${extracted.questions.length} questões extraídas`,
      },
    });

    const createdIds: string[] = [];
    let failed = 0;
    let duplicates = 0;

    for (const [index, question] of extracted.questions.entries()) {
      if (await isCancelled(jobId)) return finishCancelled(jobId);

      const label = `Questão ${question.number ?? index + 1}`;
      await prisma.questionImportJob.update({ where: { id: jobId }, data: { currentItem: label } });

      if (!question.statement.trim() || question.alternatives.length < 2) {
        failed += 1;
        await prisma.questionImportItem.create({
          data: {
            jobId,
            number: question.number,
            status: "failed",
            error: "Questão sem enunciado ou com menos de duas alternativas.",
            needsReview: true,
          },
        });
        continue;
      }

      const sourceHash = questionSourceHash(question.statement, question.alternatives);
      const existing = await prisma.question.findUnique({ where: { sourceHash } });
      if (existing) {
        duplicates += 1;
        await prisma.questionImportItem.create({
          data: { jobId, questionId: existing.id, number: question.number, status: "duplicate", sourceHash },
        });
        continue;
      }

      const issues = [...question.issues];
      if (!institution) issues.push("Instituição não identificada com segurança");
      if (!metadata.year) issues.push("Ano não identificado com segurança");

      const assetRows = await saveQuestionAssets(question.assets);
      const record = await prisma.question.create({
        data: {
          examId: exam?.id ?? null,
          institutionId: institution?.id ?? null,
          year: metadata.year,
          statement: question.statement,
          alternatives: JSON.stringify(question.alternatives),
          correctOption: question.correctOption ?? null,
          resolution: question.resolution ?? null,
          difficulty: "medio",
          origin: "import",
          originalNumber: question.number,
          sourceHash,
          status: "review",
          needsReview: issues.length > 0,
          reviewReason: issues.length ? issues.join("; ") : null,
          ocrUsed: question.ocrUsed,
          sourcePage: question.sourcePage,
          extractedText: question.statement,
          assets: assetRows.length ? { create: assetRows } : undefined,
        },
      });

      await prisma.questionImportItem.create({
        data: {
          jobId,
          questionId: record.id,
          number: question.number,
          status: "draft",
          needsReview: issues.length > 0,
          sourceHash,
        },
      });
      createdIds.push(record.id);
    }

    if (await isCancelled(jobId)) return finishCancelled(jobId);

    if (createdIds.length) {
      await prisma.questionImportJob.update({
        where: { id: jobId },
        data: { phase: "classify", currentItem: "Classificando por assunto" },
      });

      if (!aiAssistantEnabled()) {
        await prisma.question.updateMany({
          where: { id: { in: createdIds } },
          data: {
            needsReview: true,
            reviewReason: "Classificação automática desativada (IA desligada); revisar matéria e assunto",
          },
        });
      } else {
        const taxonomy = await loadQuestionTaxonomy();
        for (const questionId of createdIds) {
          if (await isCancelled(jobId)) return finishCancelled(jobId);

          const question = await prisma.question.findUnique({
            where: { id: questionId },
            select: { id: true, statement: true, alternatives: true, reviewReason: true },
          });
          if (!question) continue;

          const rate = consumeRateLimit(AI_RATE_KEY);
          if (!rate.ok) {
            await prisma.question.update({
              where: { id: questionId },
              data: {
                needsReview: true,
                reviewReason: "Cota de classificação por IA esgotada; revisar matéria e assunto",
              },
            });
            continue;
          }

          const result = await classifyQuestion(
            { statement: question.statement, alternatives: parseAlternatives(question.alternatives) },
            taxonomy,
          );

          if (result.ok) {
            const reasons = [question.reviewReason, result.topicId ? null : "Assunto não identificado pela IA"].filter(Boolean);
            await prisma.question.update({
              where: { id: questionId },
              data: {
                subjectId: result.subjectId,
                topicId: result.topicId,
                difficulty: result.difficulty,
                needsReview: reasons.length > 0,
                reviewReason: reasons.length ? reasons.join("; ") : null,
              },
            });
          } else {
            const reasons = [question.reviewReason, result.reason].filter(Boolean);
            await prisma.question.update({
              where: { id: questionId },
              data: { needsReview: true, reviewReason: reasons.join("; ") },
            });
          }
        }
      }
    }

    if (await isCancelled(jobId)) return finishCancelled(jobId);

    const latest = await prisma.questionImportJob.findUnique({ where: { id: jobId }, select: { cancelRequested: true, status: true } });
    if (latest?.cancelRequested || latest?.status === "cancelled") return finishCancelled(jobId);
    await prisma.questionImportJob.update({
      where: { id: jobId },
      data: {
        status: "completed",
        phase: "done",
        processed: extracted.questions.length,
        failed,
        duplicates,
        currentItem: null,
        error: null,
      },
    });

    logger.info("Importação de prova concluída", {
      jobId,
      questions: extracted.questions.length,
      created: createdIds.length,
      duplicates,
      failed,
      ocr: extracted.usedOcr,
    });
  } catch (error) {
    logger.error("Importação de prova falhou", error);
    const latest = await prisma.questionImportJob.findUnique({ where: { id: jobId }, select: { status: true, cancelRequested: true } }).catch(() => null);
    // Não sobrescreve um job que foi cancelado/repetido enquanto este worker rodava.
    if (latest?.status === "cancelled" || latest?.cancelRequested || latest?.status === "queued") return;
    await prisma.questionImportJob.update({
      where: { id: jobId },
      data: {
        status: "failed",
        phase: "done",
        currentItem: null,
        error: errorMessage(error),
      },
    });
  }
}

export async function cancelQuestionImport(jobId: string) {
  const job = await prisma.questionImportJob.findUnique({ where: { id: jobId } });
  if (!job) throw new ApiError(404, "Importação não encontrada.");
  if (["completed", "failed", "cancelled"].includes(job.status)) throw new ApiError(400, "Esta importação já foi finalizada.");
  // Marca na hora: se o processamento estiver travado (PDF problemático), a
  // simples flag deixaria a fila "rodando" para sempre. O worker também
  // consulta cancelRequested nos checkpoints e para de escrever.
  await prisma.$transaction([
    prisma.questionImportItem.updateMany({
      where: { jobId, status: "pending" },
      data: { status: "cancelled" },
    }),
    prisma.questionImportJob.update({
      where: { id: jobId },
      data: {
        cancelRequested: true,
        status: "cancelled",
        phase: "done",
        currentItem: null,
      },
    }),
  ]);
  return { ok: true };
}

export async function retryQuestionImport(jobId: string) {
  const job = await prisma.questionImportJob.findUnique({ where: { id: jobId } });
  if (!job) throw new ApiError(404, "Importação não encontrada.");
  if (!["failed", "cancelled", "completed"].includes(job.status)) {
    throw new ApiError(400, "A importação ainda está em execução.");
  }
  // Não reaproveita resultado anterior: remove itens/questões desta importação
  // para evitar duplicar questões ao repetir.
  const questionIds = (
    await prisma.questionImportItem.findMany({
      where: { jobId, questionId: { not: null } },
      select: { questionId: true },
    })
  )
    .map((item) => item.questionId)
    .filter((id): id is string => Boolean(id));

  await prisma.$transaction([
    prisma.questionImportItem.deleteMany({ where: { jobId } }),
    ...(questionIds.length
      ? [prisma.question.deleteMany({ where: { id: { in: questionIds }, status: { in: ["draft", "review"] } } })]
      : []),
    prisma.questionImportJob.update({
      where: { id: jobId },
      data: {
        status: "queued",
        phase: "upload",
        total: 0,
        processed: 0,
        failed: 0,
        duplicates: 0,
        currentItem: null,
        error: null,
        cancelRequested: false,
        attempts: job.attempts + 1,
      },
    }),
  ]);
  kickQuestionImportWorker();
  return { ok: true };
}

export async function recoverStaleQuestionJobs() {
  await prisma.questionImportJob.updateMany({
    where: { status: "running" },
    data: { status: "queued", phase: "upload", currentItem: null, error: null },
  });
}

export function kickQuestionImportWorker() {
  if (process.env.LUMINA_DISABLE_QUESTION_IMPORT_WORKER === "1") return;
  if (globalForQuestions.questionImportBusy) return;
  globalForQuestions.questionImportBusy = true;
  void (async () => {
    try {
      while (true) {
        const job = await prisma.questionImportJob.findFirst({
          where: { status: "queued" },
          orderBy: { createdAt: "asc" },
          select: { id: true },
        });
        if (!job) break;
        await processQuestionImport(job.id);
      }
    } finally {
      globalForQuestions.questionImportBusy = false;
    }
  })().catch((error) => logger.error("Worker do banco de questões interrompido", error));
}

/** Chamado uma vez por processo em `instrumentation.ts`. */
export async function startQuestionImportWorker() {
  if (process.env.LUMINA_DISABLE_QUESTION_IMPORT_WORKER === "1") return;
  await recoverStaleQuestionJobs();
  if (globalForQuestions.questionImportTimer) return;
  globalForQuestions.questionImportTimer = setInterval(() => kickQuestionImportWorker(), 3000);
  globalForQuestions.questionImportTimer.unref?.();
  kickQuestionImportWorker();
}
