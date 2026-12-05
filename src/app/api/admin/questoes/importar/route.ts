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
    const file = form.get("file");
    if (!(file instanceof File)) throw new ApiError(400, "Envie o PDF da prova no campo \"file\".");
    if (file.size <= 0) throw new ApiError(400, "O PDF da prova está vazio.");
    if (file.size > MAX_EXAM_BYTES) throw new ApiError(413, "O PDF da prova excede 60 MB.");

    const sourceName = safeOriginalName(file.name || "prova.pdf");
    const sourceBuffer = Buffer.from(await file.arrayBuffer());
    assertPdf(sourceBuffer, "A prova");

    const sourceStorageKey = `exams/${datePrefix()}-${randomUUID()}-${sourceName}`;
    await saveQuestionFile(sourceStorageKey, sourceBuffer);

    const answerKey = form.get("gabarito");
    let gabaritoFileName: string | null = null;
    let gabaritoStorageKey: string | null = null;
    let gabaritoSize: number | null = null;
    if (answerKey instanceof File && answerKey.size > 0) {
      if (answerKey.size > MAX_ANSWER_KEY_BYTES) throw new ApiError(413, "O gabarito excede 20 MB.");
      const answerKeyBuffer = Buffer.from(await answerKey.arrayBuffer());
      assertPdf(answerKeyBuffer, "O gabarito");
      gabaritoFileName = safeOriginalName(answerKey.name || "gabarito.pdf");
      gabaritoStorageKey = `gabaritos/${datePrefix()}-${randomUUID()}-${gabaritoFileName}`;
      gabaritoSize = answerKeyBuffer.length;
      await saveQuestionFile(gabaritoStorageKey, answerKeyBuffer);
    }

    const job = await prisma.questionImportJob.create({
      data: {
        adminId: admin.id,
        fileName: sourceName,
        sourceStorageKey,
        sourceSize: sourceBuffer.length,
        gabaritoFileName,
        gabaritoStorageKey,
        gabaritoSize,
        status: "queued",
        phase: "upload",
      },
    });

    kickQuestionImportWorker();
    logger.info("Importação de prova enfileirada", { adminId: admin.id, jobId: job.id, fileName: sourceName });

    return json({ job }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
