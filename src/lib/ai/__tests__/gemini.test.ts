import { describe, expect, it, vi } from "vitest";
import { GeminiError, buildStudyMaterialPrompt, generateStudyMaterial } from "../gemini";

const validMaterial = {
  summary: "A aula explica funções quadráticas.",
  concepts: [{ term: "Parábola", definition: "Gráfico de uma função quadrática." }],
  formulas: [{ name: "Bhaskara", expression: "x = (-b ± √Δ) / 2a", when: "equações do 2º grau" }],
  examPoints: ["Identificar concavidade pelo sinal de a."],
  review: ["Δ > 0: duas raízes reais."],
  flashcards: [{ front: "O que é Δ?", back: "b² - 4ac" }],
};

function geminiResponse(text: string) {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("generateStudyMaterial (Gemini)", () => {
  it("monta o prompt rígido e devolve o JSON validado", async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiResponse(JSON.stringify(validMaterial)));

    const result = await generateStudyMaterial("Transcrição da aula de matemática.", {
      apiKey: "gemini-key",
      model: "gemini-test-model",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result).toEqual(validMaterial);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:generateContent?key=gemini-key",
    );
    expect(init.method).toBe("POST");

    const body = JSON.parse(String(init.body)) as {
      contents: Array<{ parts: Array<{ text: string }> }>;
      generationConfig: { responseMimeType: string };
    };
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    const prompt = body.contents[0].parts[0].text;
    expect(prompt).toContain("Transcrição da aula de matemática.");
    expect(prompt).toContain("Não invente");
    expect(prompt).toContain("APENAS com um objeto JSON");
  });

  it("aceita JSON em bloco de código (defensivo)", async () => {
    const fenced = "```json\n" + JSON.stringify(validMaterial) + "\n```";
    const fetchMock = vi.fn().mockResolvedValue(geminiResponse(fenced));

    const result = await generateStudyMaterial("conteúdo", {
      apiKey: "key",
      model: "m",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.summary).toBe(validMaterial.summary);
  });

  it("rejeita JSON fora do formato esperado", async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiResponse(JSON.stringify({ summary: "" })));

    await expect(
      generateStudyMaterial("conteúdo", {
        apiKey: "key",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ name: "GeminiError", kind: "invalid", status: 502 });
  });

  it("rejeita resposta sem JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiResponse("desculpe, não consegui"));

    await expect(
      generateStudyMaterial("conteúdo", {
        apiKey: "key",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(GeminiError);
  });

  it("mapeia 429 do Gemini", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "quota" }), { status: 429 }),
    );

    await expect(
      generateStudyMaterial("conteúdo", {
        apiKey: "key",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ name: "GeminiError", kind: "http", status: 429 });
  });

  it("falha sem chave sem chamar a rede", async () => {
    const fetchMock = vi.fn();

    await expect(
      generateStudyMaterial("conteúdo", {
        apiKey: "",
        model: "m",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ kind: "config" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("expõe o prompt para inspeção", () => {
    const prompt = buildStudyMaterialPrompt("texto da aula");
    expect(prompt).toContain("texto da aula");
    expect(prompt).toContain("ensino médio");
    expect(prompt).toContain('"flashcards"');
  });
});
