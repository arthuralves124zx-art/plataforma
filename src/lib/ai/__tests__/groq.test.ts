import { describe, expect, it, vi } from "vitest";
import { GroqError, transcribeChunk } from "../groq";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("transcribeChunk (Groq)", () => {
  it("envia multipart e normaliza texto + segmentos (verbose_json)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        text: "Olá, mundo.",
        language: "portuguese",
        duration: 2.4,
        segments: [
          { start: 0, end: 1.1, text: "Olá," },
          { start: 1.1, end: 2.4, text: "mundo." },
        ],
      }),
    );

    const result = await transcribeChunk({
      audioBuffer: Buffer.from("fake-audio"),
      mimeType: "audio/webm",
      apiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.text).toBe("Olá, mundo.");
    expect(result.segments).toEqual([
      { startSec: 0, endSec: 1.1, text: "Olá," },
      { startSec: 1.1, endSec: 2.4, text: "mundo." },
    ]);
    expect(result.language).toBe("portuguese");
    expect(result.durationSec).toBe(2.4);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-key");

    const form = init.body as FormData;
    expect(form.get("model")).toBe("whisper-large-v3");
    expect(form.get("language")).toBe("pt");
    expect(form.get("response_format")).toBe("verbose_json");
    expect(form.get("file")).toBeInstanceOf(Blob);
  });

  it("usa os segmentos quando a resposta não traz 'text'", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        segments: [
          { start: 0, end: 1, text: "parte" },
          { start: 1, end: 2, text: "dois" },
        ],
      }),
    );

    const result = await transcribeChunk({
      audioBuffer: Buffer.from("x"),
      mimeType: "audio/ogg",
      apiKey: "key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.text).toBe("parte dois");
  });

  it("mapeia 429 para GroqError http com retryAfter", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ error: "rate limit" }, 429, { "retry-after": "12" }),
    );

    await expect(
      transcribeChunk({
        audioBuffer: Buffer.from("x"),
        mimeType: "audio/webm",
        apiKey: "key",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ name: "GroqError", kind: "http", status: 429, retryAfterSec: 12 });
  });

  it("mapeia timeout do AbortSignal para kind timeout", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new DOMException("timed out", "TimeoutError"));

    await expect(
      transcribeChunk({
        audioBuffer: Buffer.from("x"),
        mimeType: "audio/webm",
        apiKey: "key",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ name: "GroqError", kind: "timeout", status: 408 });
  });

  it("falha sem chave sem chamar a rede", async () => {
    const fetchMock = vi.fn();

    await expect(
      transcribeChunk({
        audioBuffer: Buffer.from("x"),
        mimeType: "audio/webm",
        apiKey: "",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(GroqError);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
