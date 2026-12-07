import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { handleApiError, json } from "@/lib/http";
import {
  buildStudentQuestionWhere,
  listOrderedQuestionIds,
  parseQuestionSort,
} from "@/lib/questions/student-query";

/**
 * Próxima questão na mesma sequência filtrada/ordenada do Banco de Questões.
 * Recebe os mesmos parâmetros da listagem; `id` é a questão atual.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const currentId = url.searchParams.get("id");
    const sort = parseQuestionSort(url.searchParams.get("sort"));
    const where = await buildStudentQuestionWhere(user.id, url.searchParams);

    const ids = await listOrderedQuestionIds(where, sort);
    const index = currentId ? ids.indexOf(currentId) : -1;
    // Sem contexto (ou questão fora do filtro atual): recomeça pela primeira.
    const nextId = index >= 0 ? (ids[index + 1] ?? null) : (ids[0] ?? null);

    return json({
      nextId,
      position: index >= 0 ? index + 1 : null,
      total: ids.length,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
