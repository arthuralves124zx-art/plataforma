import { requireUser } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import { getLessonForUser } from "@/lib/queries";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    return json(await getLessonForUser(id, user.id));
  } catch (error) {
    return handleApiError(error);
  }
}
