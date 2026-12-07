import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError, json } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireUser(request);
    const [institutions, subjects] = await Promise.all([
      prisma.institution.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true, slug: true } }),
      prisma.subject.findMany({
        // Matérias configuradas no banco de questões (taxonomia cadastrada).
        where: { questionTopics: { some: {} } },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: {
          id: true,
          name: true,
          slug: true,
          accent: true,
          questionTopics: {
            where: { parentId: null },
            orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
            select: {
              id: true,
              name: true,
              slug: true,
              children: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true } },
            },
          },
        },
      }),
    ]);
    return json({ institutions, subjects });
  } catch (error) {
    return handleApiError(error);
  }
}
