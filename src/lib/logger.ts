/** Logging sem dados sensíveis: tokens, senhas e hashes nunca sao serializados. */
const SENSITIVE = /authorization|cookie|set-cookie|token|secret|password|api_hash|api_id|session|code$/i;

function clean(value: unknown, depth = 0): unknown {
  if (depth > 3) return "[deep]";
  if (value instanceof Error) {
    const safe = value.message
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
      .slice(0, 300);
    return {
      name: value.name,
      message: SENSITIVE.test(safe) || safe.length < value.message.length ? "[detalhes redigidos]" : safe,
    };
  }
  if (Array.isArray(value)) return value.map((v) => clean(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([k]) => !SENSITIVE.test(k))
        .map(([k, v]) => [k, clean(v, depth + 1)]),
    );
  }
  if (typeof value === "string" && value.length > 500) return value.slice(0, 500) + "…";
  return value;
}

export const logger = {
  info(message: string, meta?: unknown) {
    console.log(`[lumina] ${message}`, meta === undefined ? "" : clean(meta));
  },
  warn(message: string, meta?: unknown) {
    console.warn(`[lumina] ${message}`, meta === undefined ? "" : clean(meta));
  },
  error(message: string, meta?: unknown) {
    console.error(`[lumina] ${message}`, meta === undefined ? "" : clean(meta));
  },
};
