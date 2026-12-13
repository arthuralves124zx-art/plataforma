import { describe, expect, it } from "vitest";
import { withTimeout } from "../src/lib/questions/timeout";

describe("withTimeout", () => {
  it("devolve o valor quando a promessa termina a tempo", async () => {
    await expect(withTimeout(Promise.resolve(42), 1000, "teste")).resolves.toBe(42);
  });

  it("rejeita quando a promessa trava (job não fica rodando para sempre)", async () => {
    const never = new Promise<number>(() => undefined);
    await expect(withTimeout(never, 20, "Extração do PDF")).rejects.toThrow(/Extração do PDF excedeu/);
  });

  it("propaga o erro original", async () => {
    await expect(withTimeout(Promise.reject(new Error("falhou")), 1000, "teste")).rejects.toThrow("falhou");
  });

  it("sem limite configurado, não interfere", async () => {
    await expect(withTimeout(Promise.resolve("ok"), 0, "teste")).resolves.toBe("ok");
  });
});
