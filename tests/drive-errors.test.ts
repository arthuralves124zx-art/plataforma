import { describe, expect, it } from "vitest";
import { DRIVE_RECONNECT_REASON, isDriveAuthError } from "../src/lib/storage/drive-errors";

describe("isDriveAuthError", () => {
  it("reconhece invalid_grant do googleapis", () => {
    const error = new Error("invalid_grant");
    (error as Error & { code?: number }).code = 400;
    expect(isDriveAuthError(error)).toBe(true);
  });

  it("reconhece token revogado no corpo da resposta", () => {
    const error = Object.assign(new Error("Bad Request"), {
      response: { data: { error: "invalid_grant", error_description: "Token has been expired or revoked." } },
    });
    expect(isDriveAuthError(error)).toBe(true);
  });

  it("reconhece credenciais inválidas do Drive", () => {
    const error = Object.assign(new Error("Request had invalid authentication credentials."), { code: 401 });
    expect(isDriveAuthError(error)).toBe(true);
  });

  it("não confunde falhas comuns com problema de autorização", () => {
    expect(isDriveAuthError(new Error("socket hang up"))).toBe(false);
    expect(isDriveAuthError(Object.assign(new Error("Not Found"), { code: 404 }))).toBe(false);
    expect(isDriveAuthError(null)).toBe(false);
  });

  it("expõe um motivo estável para o painel", () => {
    expect(DRIVE_RECONNECT_REASON).toBe("invalid_grant");
  });
});
