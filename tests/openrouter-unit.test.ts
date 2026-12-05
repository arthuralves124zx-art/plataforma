import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { OpenRouterError, generateOpenRouterJson } from "../src/lib/ai/openrouter";

const schema = z.object({ ok: z.boolean(), n: z.number() });

function response(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("Cliente OpenRouter", () => {
  it("envia o modelo configurado e valida o JSON", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      response({
        choices: [{ message: { content: JSON.stringify({ ok: true, n: 7 }) } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
    );

    const result = await generateOpenRouterJson({
      prompt: "gere algo",
      schema,
      apiKey: "test-key",
      model: "deepseek/teste",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: true, n: 7 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain("/chat/completions");
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.model).toBe("deepseek/teste");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer test-key" });
  });

  it("omite response_format em modelos :free (sem structured outputs)", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      response({ choices: [{ message: { content: JSON.stringify({ ok: true, n: 1 }) } }] }),
    );

    await generateOpenRouterJson({
      prompt: "gere algo",
      schema,
      apiKey: "test-key",
      model: "nvidia/nemotron-3-ultra-550b-a55b:free",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.response_format).toBeUndefined();
  });

  it("mapeia 429 com retry-after", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      response({ error: { message: "rate limit" } }, 429, { "retry-after": "2" }),
    );

    await expect(
      generateOpenRouterJson({
        prompt: "gere algo",
        schema,
        apiKey: "test-key",
        model: "deepseek/teste",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ name: "OpenRouterError", kind: "http", status: 429, retryAfterSec: 2 });
  });

  it("rejeita conteúdo que não é JSON", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      response({ choices: [{ message: { content: "não é json" } }] }),
    );

    await expect(
      generateOpenRouterJson({
        prompt: "gere algo",
        schema,
        apiKey: "test-key",
        model: "deepseek/teste",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ kind: "invalid" });
  });

  it("exige chave configurada", async () => {
    await expect(
      generateOpenRouterJson({ prompt: "gere algo", schema, apiKey: "" }),
    ).rejects.toBeInstanceOf(OpenRouterError);
  });

  it("normaliza aliases antes de validar questões", async () => {
    const { generatedPayloadSchema } = await import("../src/lib/questions/generation/schemas");
    const aliased = {
      questoes: [
        {
          enunciado: "Questão com aliases vinda do provedor, longa o suficiente para a validação.",
          opcoes: {
            A: "Certa",
            B: "Errada 1",
            C: "Errada 2",
            D: "Errada 3",
            E: "Errada 4",
          },
          gabarito: "a",
          explicacao: "A alternativa A está correta porque aplica o conceito da aula.",
          assunto: "Funções",
        },
      ],
    };
    const fetchMock = vi.fn(async () =>
      response({ choices: [{ message: { content: JSON.stringify(aliased) } }] }),
    );

    const result = await generateOpenRouterJson({
      prompt: "gere questões",
      schema: generatedPayloadSchema,
      apiKey: "test-key",
      model: "nvidia/nemotron-3-ultra-550b-a55b:free",
      normalize: "questions",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.questions).toHaveLength(1);
    expect(result.questions[0]?.correctOption).toBe("A");
    expect(result.questions[0]?.alternatives).toHaveLength(5);
    expect(result.questions[0]?.reasoning).toBe("");
  });
});
