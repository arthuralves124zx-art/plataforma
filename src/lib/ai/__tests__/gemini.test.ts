import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { GeminiError, generateGeminiJson } from "../gemini";

const schema = z.object({ answer: z.string().trim().min(1), items: z.array(z.string()).default([]) });

function geminiResponse(text: string, extra: Record<string, unknown> = {}) {
  return new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], ...extra }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    },
  );
}

describe("generateGeminiJson", () => {
  it("envia prompt, configuração JSON e devolve o JSON validado", async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiResponse(JSON.stringify({ answer: "ok", items: ["a"] })));

    const result = await generateGeminiJson({
      prompt: "Analise a transcrição.",
      schema,
      apiKey: "gemini-key",
      model: "gemini-test-model",
      fetchImpl: fetchMock as unknown as typeof fetch,
      label: "teste",
      jsonSchema: { type: "object" },
    });

    expect(result).toEqual({ answer: "ok", items: ["a"] });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:generateContent?key=gemini-key",
    );
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body)) as {
      contents: Array<{ parts: Array<{ text: string }> }>;
      generationConfig: { responseMimeType: string; maxOutputTokens: number; temperature: number; responseSchema?: unknown };
    };
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.generationConfig.temperature).toBe(0.2);
    expect(body.generationConfig.maxOutputTokens).toBeGreaterThanOrEqual(8192);
    expect(body.generationConfig.responseSchema).toEqual({ type: "object" });
    expect(body.contents[0].parts[0].text).toContain("Analise a transcrição.");
    expect(body.contents[0].parts[0].text).toContain("UM ÚNICO objeto JSON válido");
  });

  it("aceita JSON em bloco de código (defensivo)", async () => {
    const fenced = "```json\n" + JSON.stringify({ answer: "ok" }) + "\n```";
    const fetchMock = vi.fn().mockResolvedValue(geminiResponse(fenced));

    const result = await generateGeminiJson({
      prompt: "prompt",
      schema,
      apiKey: "key",
      model: "m",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.answer).toBe("ok");
  });

  it("extrai JSON mesmo com texto ao redor", async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiResponse('Aqui está: {"answer":"ok"} fim'));
    const result = await generateGeminiJson({
      prompt: "prompt",
      schema,
      apiKey: "key",
      model: "m",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.answer).toBe("ok");
  });

  it("aceita JSON com trailing comma simples", async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiResponse('{"answer":"ok","items":["a",],}'));
    const result = await generateGeminiJson({
      prompt: "prompt",
      schema,
      apiKey: "key",
      model: "m",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result).toEqual({ answer: "ok", items: ["a"] });
  });

  it("rejeita JSON fora do formato esperado", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(geminiResponse(JSON.stringify({ answer: "" })))
      .mockResolvedValueOnce(geminiResponse(JSON.stringify({ answer: "" })));

    await expect(
      generateGeminiJson({
        prompt: "prompt",
        schema,
        apiKey: "key",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ name: "GeminiError", kind: "invalid", status: 502 });
    // 1 tentativa original + 1 reparo
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("faz no máximo 1 retry de reparo e recupera JSON válido", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(geminiResponse("não é json"))
      .mockResolvedValueOnce(geminiResponse(JSON.stringify({ answer: "recuperado", items: [] })));

    const result = await generateGeminiJson({
      prompt: "prompt original",
      schema,
      apiKey: "key",
      model: "m",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.answer).toBe("recuperado");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [, secondInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    const secondBody = JSON.parse(String(secondInit.body)) as { contents: Array<{ parts: Array<{ text: string }> }> };
    expect(secondBody.contents[0].parts[0].text).toContain("Corrija a resposta abaixo");
  });

  it("rejeita resposta sem JSON (invalid_json)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(geminiResponse("desculpe, não consegui"))
      .mockResolvedValueOnce(geminiResponse("ainda sem json"));

    await expect(
      generateGeminiJson({
        prompt: "prompt",
        schema,
        apiKey: "key",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ name: "GeminiError", kind: "invalid", message: expect.stringContaining("invalid_json") });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejeita resposta vazia", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(geminiResponse("   "))
      .mockResolvedValueOnce(geminiResponse(""));

    await expect(
      generateGeminiJson({
        prompt: "prompt",
        schema,
        apiKey: "key",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ name: "GeminiError", kind: "invalid", message: expect.stringContaining("invalid_json") });
  });

  it("rejeita resposta truncada por MAX_TOKENS sem loop de reparo", async () => {
    const truncated = new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"answer":"ok"' }] }, finishReason: "MAX_TOKENS" }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
    const fetchMock = vi.fn().mockResolvedValue(truncated);

    await expect(
      generateGeminiJson({
        prompt: "prompt",
        schema,
        apiKey: "key",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ kind: "invalid", message: expect.stringContaining("truncada") });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("mapeia 429 do Gemini", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "quota" }), { status: 429 }));

    await expect(
      generateGeminiJson({
        prompt: "prompt",
        schema,
        apiKey: "key",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ name: "GeminiError", kind: "http", status: 429 });
  });

  it("falha sem chave sem chamar a rede", async () => {
    const fetchMock = vi.fn();

    await expect(
      generateGeminiJson({
        prompt: "prompt",
        schema,
        apiKey: "",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ kind: "config" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("mapeia conteúdo bloqueado", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } }), { status: 200 }),
    );

    await expect(
      generateGeminiJson({
        prompt: "prompt",
        schema,
        apiKey: "key",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ kind: "blocked" });
  });
});
