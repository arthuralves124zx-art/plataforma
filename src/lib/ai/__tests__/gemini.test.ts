import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { GeminiError, generateGeminiJson } from "../gemini";

const schema = z.object({ answer: z.string().trim().min(1), items: z.array(z.string()).default([]) });

function geminiResponse(text: string, extra: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], ...extra }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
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
    });

    expect(result).toEqual({ answer: "ok", items: ["a"] });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:generateContent?key=gemini-key",
    );
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body)) as {
      contents: Array<{ parts: Array<{ text: string }> }>;
      generationConfig: { responseMimeType: string; maxOutputTokens: number };
    };
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.generationConfig.maxOutputTokens).toBeGreaterThan(0);
    expect(body.contents[0].parts[0].text).toContain("Analise a transcrição.");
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

  it("rejeita JSON fora do formato esperado", async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiResponse(JSON.stringify({ answer: "" })));

    await expect(
      generateGeminiJson({
        prompt: "prompt",
        schema,
        apiKey: "key",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ name: "GeminiError", kind: "invalid", status: 502 });
  });

  it("rejeita resposta sem JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiResponse("desculpe, não consegui"));

    await expect(
      generateGeminiJson({
        prompt: "prompt",
        schema,
        apiKey: "key",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(GeminiError);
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
