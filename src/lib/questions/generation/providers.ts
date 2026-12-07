import { env } from "@/lib/env";
import type { ProviderResolution, QuestionProvider } from "./types";

/**
 * Roteamento primário:
 * - Matemática, Física e Cálculo -> Nemotron via OpenRouter (modelo free por padrão).
 * - Demais matérias              -> Gemini (Flash por padrão).
 *
 * Fallback: Groq (GPT-OSS) entra automaticamente quando o provedor primário
 * responde 429 (limite de requisição).
 */
const OPENROUTER_SUBJECTS = new Set(["matematica", "fisica", "calculo"]);

export const FALLBACK_PROVIDER: QuestionProvider = "groq";

export function providerForSubject(subjectSlug: string): QuestionProvider {
  return OPENROUTER_SUBJECTS.has(subjectSlug) ? "openrouter" : "gemini";
}

export function modelForProvider(provider: QuestionProvider): string {
  if (provider === "openrouter") return env.OPENROUTER_MATH_MODEL;
  if (provider === "groq") return env.GROQ_QUESTION_MODEL;
  return env.GEMINI_QUESTION_MODEL;
}

export function providerConfigured(provider: QuestionProvider): boolean {
  if (provider === "openrouter") return Boolean(env.OPENROUTER_API_KEY);
  if (provider === "groq") return Boolean(env.GROQ_QUESTION_API_KEY || env.GROQ_API_KEY);
  return Boolean(env.GEMINI_API_KEY);
}

export function resolveProvider(subjectSlug: string): ProviderResolution {
  const provider = providerForSubject(subjectSlug);
  return { provider, model: modelForProvider(provider), configured: providerConfigured(provider) };
}

/** Fallback usado apenas em rate limit (429) do provedor primário. */
export function resolveFallbackProvider(): ProviderResolution {
  return {
    provider: FALLBACK_PROVIDER,
    model: modelForProvider(FALLBACK_PROVIDER),
    configured: providerConfigured(FALLBACK_PROVIDER),
  };
}

export function providerReadiness(): Record<QuestionProvider, boolean> {
  return {
    openrouter: providerConfigured("openrouter"),
    gemini: providerConfigured("gemini"),
    groq: providerConfigured("groq"),
  };
}
