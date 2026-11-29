import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import { driveStatus, findDriveVideos } from "@/lib/storage/drive";
import { prisma } from "@/lib/db";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const [status, files, lessons] = await Promise.all([
      driveStatus().catch((error) => ({ connected: false, reason: error instanceof Error ? error.message : "erro" })),
      findDriveVideos(30).catch(() => []),
      prisma.lesson.findMany({
        orderBy: { createdAt: "desc" },
        take: 30,
        select: { id: true, title: true, driveFileId: true, sizeBytes: true, importStatus: true },
      }),
    ]);
    return json({
      status,
      files,
      lessons: lessons.map((l) => ({ ...l, sizeBytes: l.sizeBytes ? Number(l.sizeBytes) : null })),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
