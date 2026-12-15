import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ApiError, handleApiError, json } from "@/lib/http";
import { logger } from "@/lib/logger";
import { kickQuestionImportWorker } from "@/lib/questions/importer/worker";
import { safeOriginalName, saveQuestionFile } from "@/lib/questions/storage";

export const runtime = "nodejs";

const MAX_EXAM_BYTES = 60 * 1024 * 1024;
const MAX_ANSWER_KEY_BYTES = 20 * 1024 * 1024;
const MAX_BATCH_FILES = 30;

function assertPdf(buffer: Buffer, label: string) {
  if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new ApiError(400, `${label} precisa ser um arquivo PDF válido.`);
  }
}

function datePrefix() {
  const now = new Date();
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
}

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    const admin = await requireAdmin(request);

    const form = await request.formData();
    const files = form.getAll("file").filter((v): v is File => v instanceof File && v.size > 0);
    if (files.length === 0) throw new ApiError(400, "Envie ao menos um PDF de prova no campo \"file\".");
    if (files.length > MAX_BATCH_FILES) throw new ApiError(400, `Envie no máximo ${MAX_BATCH_FILES} arquivos por lote.`);

    const answerKey = form.get("gabarito");
    const answerKeyFile = answerKey instanceof File && answerKey.size > 0 ? answerKey : null;
    if (files.length > 1 && answerKeyFile) {
      throw new ApiError(400, "Gabarito separado só pode ser enviado com uma única prova por vez.");
    }

    let gabaritoFileName: string | null = null;
    let gabaritoStorageKey: string | null = null;
    let gabaritoSize: number | null = null;
    let gabaritoBuffer: Buffer | null = null;
    if (answerKeyFile) {
      if (answerKeyFile.size > MAX_ANSWER_KEY_BYTES) throw new ApiError(413, "O gabarito excede 20 MB.");
      gabaritoBuffer = Buffer.from(await answerKeyFile.arrayBuffer());
      assertPdf(gabaritoBuffer, "O gabarito");
      gabaritoFileName = safeOriginalName(answerKeyFile.name || "gabarito.pdf");
    }

    const jobs = [];
    for (const file of files) {
      if (file.size > MAX_EXAM_BYTES) throw new ApiError(413, `O PDF "${file.name}" excede 60 MB.`);
      const sourceName = safeOriginalName(file.name || "prova.pdf");
      const sourceBuffer = Buffer.from(await file.arrayBuffer());
      assertPdf(sourceBuffer, `A prova "${sourceName}"`);

      const sourceStorageKey = `exams/${datePrefix()}-${randomUUID()}-${sourceName}`;
      await saveQuestionFile(sourceStorageKey, sourceBuffer);

      let thisGabaritoKey: string | null = null;
      let thisGabaritoName: string | null = null;
      let thisGabaritoSize: number | null = null;
      if (gabaritoBuffer && gabaritoFileName) {
        thisGabaritoName = gabaritoFileName;
        thisGabaritoKey = `gabaritos/${datePrefix()}-${randomUUID()}-${gabaritoFileName}`;
        thisGabaritoSize = gabaritoBuffer.length;
        await saveQuestionFile(thisGabaritoKey, gabaritoBuffer);
      }

      const job = await prisma.questionImportJob.create({
        data: {
          adminId: admin.id,
          fileName: sourceName,
          sourceStorageKey,
          sourceSize: sourceBuffer.length,
          gabaritoFileName: thisGabaritoName,
          gabaritoStorageKey: thisGabaritoKey,
          gabaritoSize: thisGabaritoSize,
          status: "queued",
          phase: "upload",
        },
      });
      jobs.push(job);
      logger.info("Importação de prova enfileirada", { adminId: admin.id, jobId: job.id, fileName: sourceName });
    }

    kickQuestionImportWorker();
    return json({ job: jobs[0] ?? null, jobs, enqueued: jobs.length }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
