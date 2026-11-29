import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";

const schema = z.object({
  type: z.enum(["subject", "module", "lesson"]),
  ids: z.array(z.string().min(1)).min(1).max(500),
  parentId: z.string().optional(),
});

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    const admin = await requireAdmin(request);
    const { type, ids, parentId } = await parseBody(request, schema);
    if (admin.role !== "ADMIN") throw new ApiError(403, "Negado.");

    const updates = ids.map((id, sortOrder) => {
      if (type === "subject") return prisma.subject.update({ where: { id }, data: { sortOrder } });
      if (type === "module") return prisma.module.update({ where: { id }, data: { sortOrder } });
      return prisma.lesson.update({ where: { id }, data: { position: sortOrder } });
    });
    await prisma.$transaction(updates);
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
