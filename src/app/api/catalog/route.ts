import { requireUser } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import { getCatalog } from "@/lib/queries";

export async function GET(request: Request) {
  try {
    await requireUser(request);
    return json({ subjects: await getCatalog() });
  } catch (error) {
    return handleApiError(error);
  }
}
