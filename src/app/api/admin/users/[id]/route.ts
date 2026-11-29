import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { hashPassword } from "@/lib/passwords";
import { ApiError, handleApiError, json, parseBody } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  email: z.string().trim().toLowerCase().email().optional(),
  role: z.enum(["STUDENT", "ADMIN"]).optional(),
  password: z.string().min(10).max(200).optional(),
  active: z.boolean().optional(),
});

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    const admin = await requireAdmin(request);
    const { id } = await params;
    const input = await parseBody(request, schema);
    const target = await prisma.user.findUnique({ where: { id } });
    if (!target) throw new ApiError(404, "Usuário não encontrado.");
    if (id === admin.id && (input.role === "STUDENT" || input.active === false)) {
      throw new ApiError(400, "Você não pode remover seu próprio acesso administrativo.");
    }
    const user = await prisma.user.update({
      where: { id },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.email ? { email: input.email } : {}),
        ...(input.role ? { role: input.role } : {}),
        ...(input.password ? { passwordHash: await hashPassword(input.password) } : {}),
      },
      select: { id: true, name: true, email: true, role: true, createdAt: true },
    });
    // Troca de senha ou desativação revoga todas as sessões existentes.
    if (input.active === false || input.password) await prisma.session.deleteMany({ where: { userId: id } });
    return json({ user });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    requireCsrf(request);
    const admin = await requireAdmin(request);
    const { id } = await params;
    if (id === admin.id) throw new ApiError(400, "Você não pode excluir sua própria conta.");
    await prisma.user.delete({ where: { id } });
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
