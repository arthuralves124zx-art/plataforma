import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { handleApiError, json, parseBody } from "@/lib/http";
import { hashPassword } from "@/lib/passwords";
import { userSchema } from "@/lib/validation";
import { ApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    return json({
      users: await prisma.user.findMany({
        orderBy: { createdAt: "desc" },
        select: { id: true, name: true, email: true, role: true, createdAt: true },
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
    const input = await parseBody(request, userSchema);
    if (await prisma.user.findUnique({ where: { email: input.email } })) {
      throw new ApiError(409, "Já existe um usuário com este e-mail.");
    }
    const passwordHash = await hashPassword(input.password);
    const user = await prisma.user.create({
      data: { name: input.name, email: input.email, passwordHash, role: input.role },
      select: { id: true, name: true, email: true, role: true, createdAt: true },
    });
    return json({ user }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
