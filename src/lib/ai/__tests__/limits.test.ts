import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { env } from "@/lib/env";
import {
  activeTranscriptionCount,
  consumeRateLimit,
  resetAiLimitsForTests,
  tryAcquireTranscriptionSlot,
} from "../limits";

const mutableEnv = env as unknown as Record<string, number>;
const original = {
  AI_RATE_LIMIT_PER_MIN: mutableEnv.AI_RATE_LIMIT_PER_MIN,
  AI_RATE_LIMIT_PER_DAY: mutableEnv.AI_RATE_LIMIT_PER_DAY,
  AI_MAX_CONCURRENT_TRANSCRIPTS: mutableEnv.AI_MAX_CONCURRENT_TRANSCRIPTS,
};

beforeEach(() => {
  resetAiLimitsForTests();
  mutableEnv.AI_RATE_LIMIT_PER_MIN = 3;
  mutableEnv.AI_RATE_LIMIT_PER_DAY = 10;
  mutableEnv.AI_MAX_CONCURRENT_TRANSCRIPTS = 1;
});

afterEach(() => {
  Object.assign(mutableEnv, original);
  resetAiLimitsForTests();
});

describe("limites do piloto IA", () => {
  it("bloqueia acima do limite por minuto", () => {
    expect(consumeRateLimit("user-1").ok).toBe(true);
    expect(consumeRateLimit("user-1").ok).toBe(true);
    expect(consumeRateLimit("user-1").ok).toBe(true);

    const blocked = consumeRateLimit("user-1");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.scope).toBe("minute");
      expect(blocked.retryAfterMs).toBeGreaterThan(0);
    }
  });

  it("conta por chave (usuário)", () => {
    consumeRateLimit("user-1");
    consumeRateLimit("user-1");
    consumeRateLimit("user-1");
    expect(consumeRateLimit("user-1").ok).toBe(false);
    expect(consumeRateLimit("user-2").ok).toBe(true);
  });

  it("bloqueia acima do limite diário", () => {
    mutableEnv.AI_RATE_LIMIT_PER_MIN = 100;
    mutableEnv.AI_RATE_LIMIT_PER_DAY = 2;

    expect(consumeRateLimit("user-day").ok).toBe(true);
    expect(consumeRateLimit("user-day").ok).toBe(true);

    const blocked = consumeRateLimit("user-day");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.scope).toBe("day");
  });

  it("libera a janela depois que o minuto passa", () => {
    const start = 1_000_000;
    expect(consumeRateLimit("user-time", start).ok).toBe(true);
    expect(consumeRateLimit("user-time", start + 1_000).ok).toBe(true);
    expect(consumeRateLimit("user-time", start + 2_000).ok).toBe(true);
    expect(consumeRateLimit("user-time", start + 3_000).ok).toBe(false);

    // 61s depois a janela do minuto já reiniciou (a do dia não).
    expect(consumeRateLimit("user-time", start + 61_000).ok).toBe(true);
  });

  it("respeita a concorrência máxima e libera a vaga", () => {
    const release = tryAcquireTranscriptionSlot();
    expect(release).not.toBeNull();
    expect(activeTranscriptionCount()).toBe(1);

    expect(tryAcquireTranscriptionSlot()).toBeNull();

    release?.();
    expect(activeTranscriptionCount()).toBe(0);

    const again = tryAcquireTranscriptionSlot();
    expect(again).not.toBeNull();
    again?.();
  });

  it("liberar duas vezes não zera vaga de outra transcrição", () => {
    mutableEnv.AI_MAX_CONCURRENT_TRANSCRIPTS = 2;
    const first = tryAcquireTranscriptionSlot();
    const second = tryAcquireTranscriptionSlot();
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();

    first?.();
    first?.();
    expect(activeTranscriptionCount()).toBe(1);
    second?.();
    expect(activeTranscriptionCount()).toBe(0);
  });
});
