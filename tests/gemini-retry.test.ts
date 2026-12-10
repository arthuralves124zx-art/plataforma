import { describe, expect, it } from "vitest";
import { z } from "zod";
import { GeminiError, generateGeminiJson } from "../src/lib/ai/gemini";

const schema = z.object({ ok: z.boolean() });

function geminiOk() {
  return new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function geminiError(status: number) {
  return new Response(JSON.stringify({ error: { code: status, message: "unavailable" } }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("generateGeminiJson retries", () => {
  it("insiste quando o Gemini responde 503 passageiro", async () => {
    const calls: number[] = [];
    let attempt = 0;
    const fetchImpl = (async () => {
      attempt += 1;
      calls.push(attempt);
      if (attempt < 3) return geminiError(503);
      return geminiOk();
    }) as unknown as typeof fetch;

    const result = await generateGeminiJson({
      prompt: "teste",
      schema,
      apiKey: "chave",
      fetchImpl,
      label: "teste-retry",
    });

    expect(result).toEqual({ ok: true });
    expect(calls).toHaveLength(3);
  });

  it("não repete erros definitivos (400)", async () => {
    let attempt = 0;
    const fetchImpl = (async () => {
      attempt += 1;
      return geminiError(400);
    }) as unknown as typeof fetch;

    await expect(
      generateGeminiJson({ prompt: "teste", schema, apiKey: "chave", fetchImpl, label: "teste-400" }),
    ).rejects.toBeInstanceOf(GeminiError);
    expect(attempt).toBe(1);
  });

  it("desiste depois do limite de tentativas", async () => {
    let attempt = 0;
    const fetchImpl = (async () => {
      attempt += 1;
      return geminiError(503);
    }) as unknown as typeof fetch;

    await expect(
      generateGeminiJson({ prompt: "teste", schema, apiKey: "chave", fetchImpl, label: "teste-503" }),
    ).rejects.toMatchObject({ kind: "http", status: 503 });
    expect(attempt).toBe(5);
  });
});
