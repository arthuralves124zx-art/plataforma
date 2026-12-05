import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError, json } from "@/lib/http";

/** Itens marcados como duplicata na importação, com a questão já existente. */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const items = await prisma.questionImportItem.findMany({
      where: { status: "duplicate" },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        job: { select: { id: true, fileName: true, createdAt: true } },
        question: { select: { id: true, statement: true, status: true, originalNumber: true } },
      },
    });
    return json({ items });
  } catch (error) {
    return handleApiError(error);
  }
}
