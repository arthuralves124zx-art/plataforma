import { requireUser } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import { getSubject } from "@/lib/queries";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireUser(request);
    const { id } = await params;
    return json({ subject: await getSubject(id) });
  } catch (error) {
    return handleApiError(error);
  }
}
