import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { handleApiError, json, parseBody } from "@/lib/http";
import { slugify, subjectSchema } from "@/lib/validation";
import { logger } from "@/lib/logger";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    return json({
      subjects: await prisma.subject.findMany({
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        include: { _count: { select: { modules: true } } },
      }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    const admin = await requireAdmin(request);
    const input = await parseBody(request, subjectSchema);
    const baseSlug = slugify(input.name);
    const slug = await uniqueSlug(baseSlug);
    const subject = await prisma.subject.create({ data: { ...input, slug } });
    logger.info("Matéria criada", { adminId: admin.id, subjectId: subject.id });
    return json({ subject }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function uniqueSlug(base: string, excludeId?: string) {
  let slug = base;
  let n = 2;
  while (await prisma.subject.findFirst({ where: { slug, ...(excludeId ? { id: { not: excludeId } } : {}) } })) {
    slug = `${base}-${n++}`;
  }
  return slug;
}
