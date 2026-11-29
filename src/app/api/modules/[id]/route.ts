import { requireUser } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import { getModuleWithLessons } from "@/lib/queries";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    return json(await getModuleWithLessons(id, user.id));
  } catch (error) {
    return handleApiError(error);
  }
}
