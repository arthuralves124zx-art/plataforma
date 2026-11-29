import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { moduleSchema, slugify } from "@/lib/validation";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const { id } = await params;
    const input = await parseBody(request, moduleSchema.partial());
    const current = await prisma.module.findUnique({ where: { id } });
    if (!current) throw new ApiError(404, "Módulo não encontrado.");
    const subjectId = input.subjectId ?? current.subjectId;
    const name = input.name ?? current.name;
    let slug = current.slug;
    if (input.name || input.subjectId) {
      const base = slugify(name);
      slug = base;
      let n = 2;
      while (
        await prisma.module.findFirst({
          where: { subjectId, slug, id: { not: id } },
        })
      ) {
        slug = `${base}-${n++}`;
      }
    }
    const module = await prisma.module.update({ where: { id }, data: { ...input, subjectId, name, slug } });
    return json({ module });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const { id } = await params;
    await prisma.module.delete({ where: { id } });
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
