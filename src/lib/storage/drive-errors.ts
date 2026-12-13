/**
 * Reconhece falhas de autorização do Google (token revogado/expirado).
 * Essas falhas não são erro interno do servidor: exigem reconectar a conta no
 * painel admin, então precisam virar uma resposta clara (409) para o usuário.
 */
const AUTH_ERROR_PATTERN =
  /invalid_grant|invalid_request|unauthorized_client|token has been expired or revoked|invalid authentication credentials/i;

export const DRIVE_RECONNECT_MESSAGE =
  "A conexão com o Google Drive expirou. Reconecte a conta Google em Admin → Integrações para voltar a assistir às aulas e baixar PDFs.";

export const DRIVE_RECONNECT_REASON = "invalid_grant";

/** Verifica mensagem e corpo de erro do Gaxios/googleapis sem depender do tipo concreto. */
export function isDriveAuthError(error: unknown): boolean {
  if (!error) return false;
  const candidates: string[] = [];
  if (error instanceof Error) candidates.push(error.message);
  if (typeof error === "string") candidates.push(error);
  const response = (error as { response?: { data?: unknown } }).response;
  if (response?.data !== undefined) {
    candidates.push(typeof response.data === "string" ? response.data : JSON.stringify(response.data));
  }
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string") candidates.push(code);
  return AUTH_ERROR_PATTERN.test(candidates.join(" "));
}
