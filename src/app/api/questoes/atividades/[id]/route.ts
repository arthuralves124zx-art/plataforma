import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ApiError, handleApiError, json } from "@/lib/http";
import { serializeActivityDetail } from "@/lib/questions/activities/serialize";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    const user = await requireUser(request);
    const { id } = await params;

    const activity = await prisma.questionActivity.findUnique({
      where: { id },
      include: {
        subject: { select: { id: true, name: true, accent: true } },
        topic: { select: { id: true, name: true } },
        items: { orderBy: { position: "asc" } },
      },
    });
    if (!activity || activity.userId !== user.id) throw new ApiError(404, "Atividade não encontrada.");

    return json({
      activity: serializeActivityDetail(activity, activity.status === "completed"),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
