import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";
import { slugify, subjectSchema } from "@/lib/validation";
import { uniqueSlug } from "../route";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const { id } = await params;
    const input = await parseBody(request, subjectSchema.partial());
    const current = await prisma.subject.findUnique({ where: { id } });
    if (!current) throw new ApiError(404, "Matéria não encontrada.");
    const name = input.name ?? current.name;
    const subject = await prisma.subject.update({
      where: { id },
      data: {
        ...input,
        name,
        slug: input.name ? await uniqueSlug(slugify(name), id) : current.slug,
      },
    });
    return json({ subject });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const { id } = await params;
    await prisma.subject.delete({ where: { id } });
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
