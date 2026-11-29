import { requireUser } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import { getDashboard } from "@/lib/queries";

export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
    return json(await getDashboard(user.id));
  } catch (error) {
    return handleApiError(error);
  }
}
