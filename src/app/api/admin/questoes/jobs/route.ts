import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError, json } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const jobs = await prisma.questionImportJob.findMany({
      orderBy: { createdAt: "desc" },
      take: 40,
      include: {
        _count: { select: { items: true } },
        institution: { select: { id: true, name: true } },
        exam: { select: { id: true, name: true, year: true } },
      },
    });
    return json({ jobs });
  } catch (error) {
    return handleApiError(error);
  }
}
