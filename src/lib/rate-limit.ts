type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 2000;

/** Limitador em memória, adequado a uma instância. Em cluster, substituir por Redis. */
export function rateLimit(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  // Evita crescimento ilimitado quando o atacante inventa chaves (IP/identificador).
  if (buckets.size > MAX_BUCKETS) {
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(bucketKey);
    }
  }
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, remaining: limit - 1, resetAt: now + windowMs };
  }
  current.count += 1;
  const ok = current.count <= limit;
  return { ok, remaining: Math.max(0, limit - current.count), resetAt: current.resetAt };
}

/**
 * Prefere X-Real-IP definido pelo proxy reverso (nunca aceito do cliente).
 * X-Forwarded-For é lido de trás para frente porque o proxy confiável anexa o IP real ao final.
 */
export function clientIp(request: Request): string {
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded.split(",").map((part) => part.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1]!;
  }
  return "local";
}
