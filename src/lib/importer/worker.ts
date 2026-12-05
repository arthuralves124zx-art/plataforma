import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { ImportJob } from "@prisma/client";
import { prisma } from "../db";
import { ApiError } from "../http";
import { logger } from "../logger";
import { closeTelegramClient, downloadTelegramMedia, downloadTelegramVideo, listTopicPdfs, listTopicVideos } from "../telegram/client";
import { driveEnsureFolder, driveUpload } from "../storage/drive";
import { contentTypeFor } from "../storage/local";
import { isExampleTitle } from "../lesson-tree";
import { lessonPositionFromTitle } from "../lesson-order";
import { parsePdfCaption } from "../pdf-catalog";

const TEMP_ROOT = path.resolve(process.cwd(), process.env.TELEGRAM_TEMP_DIR ?? "storage/telegram");
const MAX_ATTEMPTS = 3;

const globalForWorker = globalThis as unknown as {
  importTimer?: NodeJS.Timeout;
  importBusy?: boolean;
};

const uploadFolderCache = new Map<string, string>();

/** Organiza os uploads em Lumina / Matéria / Módulo dentro do Drive. */
async function uploadFolderFor(moduleId: string): Promise<string> {
  const cached = uploadFolderCache.get(moduleId);
  if (cached) return cached;
  const module = await prisma.module.findUnique({
    where: { id: moduleId },
    include: { subject: true },
  });
  const rootId = await driveEnsureFolder("Lumina", null);
  const subjectId = await driveEnsureFolder(module?.subject?.name ?? "Outros", rootId);
  const folderId = await driveEnsureFolder(module?.name ?? "Geral", subjectId);
  uploadFolderCache.set(moduleId, folderId);
  return folderId;
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 500);
  return String(error).slice(0, 500);
}

function floodWaitSeconds(error: unknown): number | null {
  const seconds = (error as { seconds?: number })?.seconds;
  return typeof seconds === "number" && seconds > 0 ? Math.min(seconds, 60) : null;
}

export async function enqueueImport(input: {
  topicId?: string;
  label?: string;
  forceRedownload?: boolean;
  kind?: "video" | "pdf";
}) {
  const topic = input.topicId
    ? await prisma.telegramTopic.findUnique({ where: { id: input.topicId } })
    : null;
  if (input.topicId && !topic) throw new ApiError(404, "Configuração de tópico não encontrada.");
  const job = await prisma.importJob.create({
    data: {
      telegramTopicId: topic?.id,
      label: input.label || (input.kind === "pdf" ? `${topic?.name ?? "PDFs"} · PDFs` : topic?.name || "Importação manual"),
      kind: input.kind ?? "video",
      forceRedownload: Boolean(input.forceRedownload),
      status: "queued",
    },
  });
  kickWorker();
  return job;
}

export async function cancelImport(jobId: string) {
  const job = await prisma.importJob.findUnique({ where: { id: jobId } });
  if (!job) throw new ApiError(404, "Tarefa não encontrada.");
  if (["completed", "failed", "cancelled"].includes(job.status)) throw new ApiError(400, "Esta tarefa já foi finalizada.");
  await prisma.importJob.update({ where: { id: jobId }, data: { cancelRequested: true } });
  return { ok: true };
}

export async function retryImport(jobId: string) {
  const job = await prisma.importJob.findUnique({ where: { id: jobId }, include: { items: true } });
  if (!job) throw new ApiError(404, "Tarefa não encontrada.");
  if (!["failed", "cancelled", "completed"].includes(job.status)) throw new ApiError(400, "A tarefa ainda está em execução.");
  await prisma.$transaction([
    prisma.importItem.deleteMany({ where: { jobId } }),
    prisma.importJob.update({
      where: { id: jobId },
      data: {
        status: "queued",
        phase: "waiting",
        cancelRequested: false,
        error: null,
        processed: 0,
        failed: 0,
        total: 0,
        attempts: job.attempts + 1,
        startedAt: null,
        finishedAt: null,
      },
    }),
  ]);
  kickWorker();
  return { ok: true };
}

export async function recoverStaleJobs() {
  await prisma.importJob.updateMany({
    where: { status: "running" },
    data: {
      status: "queued",
      phase: "waiting",
      processed: 0,
      failed: 0,
      currentItem: "",
      error: null,
    },
  });
}

/** Importa os PDFs de apoio de um tópico para a biblioteca do módulo. */
async function processPdfJob(
  jobId: string,
  topic: { id: string; moduleId: string; link: string; topicId: string | null; name: string },
) {
  const job = await prisma.importJob.findUnique({ where: { id: jobId } });
  if (!job) return;

  const pdfs = await listTopicPdfs(topic.link, topic.topicId);
  await prisma.importJob.update({ where: { id: jobId }, data: { total: pdfs.length, phase: "downloading" } });
  await mkdir(TEMP_ROOT, { recursive: true });

  for (const [index, pdf] of pdfs.entries()) {
    const current = await prisma.importJob.findUnique({ where: { id: jobId } });
    if (!current || current.cancelRequested) {
      await prisma.importItem.updateMany({
        where: { jobId, status: { in: ["pending", "downloading", "uploading"] } },
        data: { status: "cancelled" },
      });
      await prisma.importJob.update({
        where: { id: jobId },
        data: { status: "cancelled", phase: "finished", finishedAt: new Date(), currentItem: "" },
      });
      return;
    }

    const parsed = parsePdfCaption(pdf.caption);
    const existing = await prisma.moduleFile.findUnique({
      where: {
        moduleId_telegramMessageId: { moduleId: topic.moduleId, telegramMessageId: pdf.messageId },
      },
    });

    if (existing && !job.forceRedownload) {
      await prisma.importItem.upsert({
        where: { jobId_sourceMessageId: { jobId, sourceMessageId: pdf.messageId } },
        create: {
          jobId,
          sourceMessageId: pdf.messageId,
          fileName: pdf.fileName,
          sizeBytes: pdf.size ? BigInt(pdf.size) : null,
          status: "skipped",
          moduleFileId: existing.id,
        },
        update: { status: "skipped", moduleFileId: existing.id },
      });
      await prisma.importJob.update({ where: { id: jobId }, data: { processed: { increment: 1 } } });
      continue;
    }

    const item = await prisma.importItem.upsert({
      where: { jobId_sourceMessageId: { jobId, sourceMessageId: pdf.messageId } },
      create: {
        jobId,
        sourceMessageId: pdf.messageId,
        fileName: pdf.fileName,
        sizeBytes: pdf.size ? BigInt(pdf.size) : null,
        status: "downloading",
      },
      update: { status: "downloading", error: null, attempts: 0, lessonId: null },
    });

    let success = false;
    let lastError = "";
    const safeName = pdf.fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
    const tempPath = path.join(TEMP_ROOT, `${randomUUID()}-pdf-${safeName}`);

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        await prisma.importItem.update({ where: { id: item.id }, data: { status: "downloading", attempts: attempt } });
        await prisma.importJob.update({
          where: { id: jobId },
          data: { phase: "downloading", currentItem: `${parsed.label} · ${pdf.fileName}` },
        });
        await downloadTelegramMedia(pdf.messageId, topic.link, topic.topicId, tempPath);

        await prisma.importItem.update({ where: { id: item.id }, data: { status: "uploading" } });
        await prisma.importJob.update({ where: { id: jobId }, data: { phase: "uploading" } });
        const folderId = await uploadFolderFor(topic.moduleId);
        const uploaded = await driveUpload(tempPath, pdf.fileName, "application/pdf", folderId);

        const data = {
          title: parsed.title,
          label: parsed.label,
          category: parsed.category,
          fileName: pdf.fileName,
          sizeBytes: BigInt(uploaded.size),
          driveFileId: uploaded.id,
          importStatus: "ready",
        };
        const file = existing
          ? await prisma.moduleFile.update({ where: { id: existing.id }, data })
          : await prisma.moduleFile.create({
              data: {
                moduleId: topic.moduleId,
                telegramMessageId: pdf.messageId,
                position: index,
                mimeType: "application/pdf",
                storageBackend: "drive",
                ...data,
              },
            });

        await prisma.importItem.update({
          where: { id: item.id },
          data: { status: "done", moduleFileId: file.id, driveFileId: uploaded.id, error: null },
        });
        await prisma.importJob.update({ where: { id: jobId }, data: { processed: { increment: 1 } } });
        success = true;
        break;
      } catch (error) {
        lastError = errorMessage(error);
        const wait = floodWaitSeconds(error);
        if (wait) await delay(wait * 1000 + 250);
        else if (attempt < MAX_ATTEMPTS) await delay(500 * attempt);
      } finally {
        await rm(tempPath, { force: true }).catch(() => undefined);
      }
    }

    if (!success) {
      await prisma.importItem.update({ where: { id: item.id }, data: { status: "failed", error: lastError } });
      await prisma.importJob.update({
        where: { id: jobId },
        data: { failed: { increment: 1 }, error: lastError },
      });
    }
  }

  const finalJob = await prisma.importJob.findUnique({ where: { id: jobId } });
  await prisma.$transaction([
    prisma.importJob.update({
      where: { id: jobId },
      data: {
        status: finalJob?.failed ? "failed" : "completed",
        phase: "finished",
        finishedAt: new Date(),
        currentItem: "",
      },
    }),
    prisma.telegramTopic.update({
      where: { id: topic.id },
      data: {
        lastImportedAt: new Date(),
        status: finalJob?.failed ? "error" : "verified",
        errorMessage: finalJob?.failed ? "Alguns PDFs falharam." : null,
      },
    }),
  ]);
}

export async function processJob(jobId: string) {
  const job = await prisma.importJob.findUnique({ where: { id: jobId }, include: { topic: true } });
  if (!job) return;
  await prisma.importJob.update({
    where: { id: jobId },
    data: {
      status: "running",
      phase: "scanning",
      startedAt: new Date(),
      error: null,
      // A contagem é refeita do zero: arquivos já importados voltam como `skipped`.
      processed: 0,
      failed: 0,
      currentItem: "",
    },
  });

  if (!job.topic) {
    await prisma.importJob.update({
      where: { id: jobId },
      data: { status: "failed", phase: "scanning", error: "Configuração de tópico removida.", finishedAt: new Date() },
    });
    return;
  }

  if (job.kind === "pdf") {
    try {
      await processPdfJob(jobId, job.topic);
    } catch (error) {
      logger.error("Falha crítica na importação de PDFs", error);
      await prisma.importJob.update({
        where: { id: jobId },
        data: { status: "failed", phase: "finished", error: errorMessage(error), finishedAt: new Date() },
      });
    }
    return;
  }

  try {
    const videos = await listTopicVideos(job.topic.link, job.topic.topicId);
    await prisma.importJob.update({ where: { id: jobId }, data: { total: videos.length, phase: "downloading" } });
    await mkdir(TEMP_ROOT, { recursive: true });

    for (const video of videos) {
      const current = await prisma.importJob.findUnique({ where: { id: jobId } });
      if (!current || current.cancelRequested) {
        await prisma.importItem.updateMany({
          where: { jobId, status: { in: ["pending", "downloading", "uploading"] } },
          data: { status: "cancelled" },
        });
        await prisma.importJob.update({
          where: { id: jobId },
          data: { status: "cancelled", phase: "finished", finishedAt: new Date() },
        });
        return;
      }

      const existingLesson = await prisma.lesson.findFirst({
        where: { moduleId: job.topic.moduleId, telegramMessageId: video.messageId },
      });
      if (existingLesson && !job.forceRedownload) {
        await prisma.importItem.upsert({
          where: { jobId_sourceMessageId: { jobId, sourceMessageId: video.messageId } },
          create: {
            jobId,
            sourceMessageId: video.messageId,
            fileName: video.fileName,
            sizeBytes: video.size ? BigInt(video.size) : null,
            status: "skipped",
            lessonId: existingLesson.id,
          },
          update: { status: "skipped", lessonId: existingLesson.id },
        });
        await prisma.importJob.update({ where: { id: jobId }, data: { processed: { increment: 1 } } });
        continue;
      }

      const item = await prisma.importItem.upsert({
        where: { jobId_sourceMessageId: { jobId, sourceMessageId: video.messageId } },
        create: {
          jobId,
          sourceMessageId: video.messageId,
          fileName: video.fileName,
          sizeBytes: video.size ? BigInt(video.size) : null,
          status: "downloading",
        },
        update: { status: "downloading", error: null, attempts: 0 },
      });

      let success = false;
      let lastError = "";
      const safeName = video.fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
      const tempPath = path.join(TEMP_ROOT, `${randomUUID()}-${safeName}`);

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
          await prisma.importItem.update({ where: { id: item.id }, data: { status: "downloading", attempts: attempt } });
          await prisma.importJob.update({
            where: { id: jobId },
            data: { phase: "downloading", currentItem: video.title },
          });
          await downloadTelegramVideo(video.messageId, job.topic.link, job.topic.topicId, tempPath);

          await prisma.importItem.update({ where: { id: item.id }, data: { status: "uploading" } });
          await prisma.importJob.update({ where: { id: jobId }, data: { phase: "uploading" } });
          const folderId = await uploadFolderFor(job.topic.moduleId);
          const uploaded = await driveUpload(tempPath, video.fileName, video.mimeType ?? contentTypeFor(video.fileName), folderId);

          const currentMax = await prisma.lesson.aggregate({
            where: { moduleId: job.topic.moduleId },
            _max: { position: true },
          });
          // A ordem didática vem do "#N" do título; a ordem de importação é só
          // um fallback para títulos sem numeração ou para exemplos.
          const numberedPosition = isExampleTitle(video.title)
            ? null
            : lessonPositionFromTitle(video.title);
          const nextPosition = numberedPosition ?? (currentMax._max.position ?? -1) + 1;

          const lessonData = {
            title: video.title,
            description: video.caption.slice(0, 1000),
            position: nextPosition,
            durationSec: video.duration,
            sizeBytes: BigInt(uploaded.size),
            mimeType: video.mimeType ?? contentTypeFor(video.fileName),
            storageBackend: "drive",
            driveFileId: uploaded.id,
            importStatus: "ready",
          };

          const parent = !existingLesson && isExampleTitle(video.title)
            ? await prisma.lesson.findFirst({
                where: { moduleId: job.topic.moduleId, parentLessonId: null },
                orderBy: { position: "desc" },
                select: { id: true },
              })
            : null;

          const lesson = existingLesson
            ? await prisma.lesson.update({ where: { id: existingLesson.id }, data: lessonData })
            : await prisma.lesson.create({
                data: {
                  moduleId: job.topic.moduleId,
                  telegramMessageId: video.messageId,
                  parentLessonId: parent?.id ?? null,
                  ...lessonData,
                },
              });

          await prisma.importItem.update({
            where: { id: item.id },
            data: { status: "done", lessonId: lesson.id, driveFileId: uploaded.id, error: null },
          });
          await prisma.importJob.update({
            where: { id: jobId },
            data: { processed: { increment: 1 } },
          });
          success = true;
          break;
        } catch (error) {
          lastError = errorMessage(error);
          const wait = floodWaitSeconds(error);
          if (wait) await delay(wait * 1000 + 250);
          else if (attempt < MAX_ATTEMPTS) await delay(500 * attempt);
        } finally {
          await rm(tempPath, { force: true }).catch(() => undefined);
        }
      }

      if (!success) {
        await prisma.importItem.update({
          where: { id: item.id },
          data: { status: "failed", error: lastError },
        });
        await prisma.importJob.update({
          where: { id: jobId },
          data: { failed: { increment: 1 }, error: lastError },
        });
      }
    }

    const finalJob = await prisma.importJob.findUnique({ where: { id: jobId } });
    await prisma.$transaction([
      prisma.importJob.update({
        where: { id: jobId },
        data: {
          status: finalJob?.failed ? "failed" : "completed",
          phase: "finished",
          finishedAt: new Date(),
          currentItem: "",
        },
      }),
      prisma.telegramTopic.update({
        where: { id: job.topic.id },
        data: { lastImportedAt: new Date(), status: finalJob?.failed ? "error" : "verified", errorMessage: finalJob?.failed ? "Alguns arquivos falharam." : null },
      }),
    ]);
  } catch (error) {
    logger.error("Falha crítica na importação", error);
    await prisma.importJob.update({
      where: { id: jobId },
      data: { status: "failed", phase: "finished", error: errorMessage(error), finishedAt: new Date() },
    });
  }
}

export function kickWorker() {
  if (globalForWorker.importBusy) return;
  globalForWorker.importBusy = true;
  void (async () => {
    try {
      while (true) {
        const job = await prisma.importJob.findFirst({
          where: { status: "queued" },
          orderBy: { createdAt: "asc" },
        });
        if (!job) break;
        await processJob(job.id);
      }
    } finally {
      await closeTelegramClient().catch(() => undefined);
    }
  })()
    .catch((error) => logger.error("Worker de importação interrompido", error))
    .finally(() => {
      globalForWorker.importBusy = false;
    });
}

/** Chamado uma vez por processo (instrumentação em instrumentation.ts). */
export async function startImportWorker() {
  await recoverStaleJobs();
  if (globalForWorker.importTimer) return;
  globalForWorker.importTimer = setInterval(() => kickWorker(), 3000);
  globalForWorker.importTimer.unref?.();
  kickWorker();
}
