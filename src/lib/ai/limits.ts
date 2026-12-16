import { env } from "@/lib/env";

/**
 * Limitador em memória do piloto IA.
 *
 * Limitações conhecidas (documentadas no piloto):
 * - Vale apenas para a instância atual (sem Redis). Em cluster cada processo
 *   tem seu próprio contador.
 * - As janelas são fixas: minuto e dia começam na primeira chamada.
 * - O contador é por chave (normalmente o id do usuário).
 */

type Bucket = { count: number; resetAt: number };

const minuteBuckets = new Map<string, Bucket>();
const dayBuckets = new Map<string, Bucket>();
const MAX_BUCKETS = 5_000;

let activeTranscripts = 0;

export { minuteBuckets };

export type RateLimitDecision =
  | { ok: true; minuteRemaining: number; dayRemaining: number }
  | { ok: false; scope: "minute" | "day"; retryAfterMs: number };

function prune(map: Map<string, Bucket>, now: number) {
  if (map.size <= MAX_BUCKETS) return;
  for (const [key, bucket] of map) {
    if (bucket.resetAt <= now) map.delete(key);
  }
}

function hit(map: Map<string, Bucket>, key: string, limit: number, windowMs: number, now: number) {
  let bucket = map.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    map.set(key, bucket);
  }
  if (bucket.count >= limit) {
    return { allowed: false as const, remaining: 0, retryAfterMs: Math.max(0, bucket.resetAt - now) };
  }
  bucket.count += 1;
  return { allowed: true as const, remaining: limit - bucket.count, retryAfterMs: 0 };
}

/** Consome 1 unidade das cotas de minuto e dia. Não incrementa se alguma estourar. */
export function consumeRateLimit(key: string, now = Date.now()): RateLimitDecision {
  prune(minuteBuckets, now);
  prune(dayBuckets, now);

  const minute = hit(minuteBuckets, key, env.AI_RATE_LIMIT_PER_MIN, 60_000, now);
  if (!minute.allowed) {
    return { ok: false, scope: "minute", retryAfterMs: minute.retryAfterMs };
  }

  const day = hit(dayBuckets, key, env.AI_RATE_LIMIT_PER_DAY, 86_400_000, now);
  if (!day.allowed) {
    // Desfaz o consumo do minuto para não "queimar" cota quando o dia estourou.
    const bucket = minuteBuckets.get(key);
    if (bucket && bucket.count > 0) bucket.count -= 1;
    return { ok: false, scope: "day", retryAfterMs: day.retryAfterMs };
  }

  return { ok: true, minuteRemaining: minute.remaining, dayRemaining: day.remaining };
}

/** Reserva uma vaga de concorrência. Devolve null quando o limite foi atingido. */
export function tryAcquireTranscriptionSlot(): (() => void) | null {
  if (activeTranscripts >= env.AI_MAX_CONCURRENT_TRANSCRIPTS) return null;
  activeTranscripts += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeTranscripts = Math.max(0, activeTranscripts - 1);
  };
}

export function activeTranscriptionCount(): number {
  return activeTranscripts;
}

/** Somente para testes: limpa contadores e vagas em uso. */
export function resetAiLimitsForTests() {
  minuteBuckets.clear();
  dayBuckets.clear();
  activeTranscripts = 0;
}
