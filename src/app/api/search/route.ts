import { requireUser } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import { searchCatalog } from "@/lib/queries";

export async function GET(request: Request) {
  try {
    await requireUser(request);
    const query = new URL(request.url).searchParams.get("q") ?? "";
    return json(await searchCatalog(query));
  } catch (error) {
    return handleApiError(error);
  }
}
