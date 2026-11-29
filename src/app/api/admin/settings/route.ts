import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAdmin, requireCsrf } from "@/lib/auth";
import { handleApiError, json, parseBody } from "@/lib/http";

const schema = z.object({ studentLoginEnabled: z.boolean() });

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const row = await prisma.credential.findUnique({
      where: { provider_key: { provider: "app", key: "student_login_enabled" } },
    });
    return json({ studentLoginEnabled: row?.value === "true" });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireCsrf(request);
    await requireAdmin(request);
    const input = await parseBody(request, schema);
    await prisma.credential.upsert({
      where: { provider_key: { provider: "app", key: "student_login_enabled" } },
      create: { provider: "app", key: "student_login_enabled", value: input.studentLoginEnabled ? "true" : "false" },
      update: { value: input.studentLoginEnabled ? "true" : "false" },
    });
    // Desativar o login de alunos também invalida sessões já abertas.
    if (!input.studentLoginEnabled) {
      await prisma.session.deleteMany({ where: { user: { role: "STUDENT" } } });
    }
    return json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
