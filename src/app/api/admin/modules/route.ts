import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { moduleSchema, slugify } from "@/lib/validation";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const subjectId = new URL(request.url).searchParams.get("subjectId");
    return json({
      modules: await prisma.module.findMany({
        where: subjectId ? { subjectId } : undefined,
        orderBy: [{ front: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
        include: { subject: true, _count: { select: { lessons: true } } },
      }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const input = await parseBody(request, moduleSchema);
    const subject = await prisma.subject.findUnique({ where: { id: input.subjectId } });
    if (!subject) throw new ApiError(404, "Matéria não encontrada.");
    const baseSlug = slugify(input.name);
    let slug = baseSlug;
    let n = 2;
    while (await prisma.module.findUnique({ where: { subjectId_slug: { subjectId: input.subjectId, slug } } })) {
      slug = `${baseSlug}-${n++}`;
    }
    const module = await prisma.module.create({ data: { ...input, slug } });
    return json({ module }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
