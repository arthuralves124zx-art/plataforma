import { aiAssistantEnabled } from "@/lib/env";
import { ApiError } from "@/lib/http";

/**
 * Enquanto AI_ASSISTANT_ENABLED não for "true", todas as rotas do assistente
 * respondem 404 — indistinguível de uma rota inexistente para quem não ativou.
 */
export function assertAiAssistantEnabled(): void {
  if (!aiAssistantEnabled()) {
    throw new ApiError(404, "Assistente de estudos indisponível.");
  }
}
