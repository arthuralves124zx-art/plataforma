"use client";

import { useMemo } from "react";
import { cn } from "@/lib/cn";
import { splitMathText } from "@/lib/math/latex";
import { renderMathToHtml } from "@/lib/math/katex";

function MathFallback({
  value,
  display,
  className,
}: {
  value: string;
  display: boolean;
  className?: string;
}) {
  return (
    <code
      title="Não foi possível renderizar esta fórmula; exibindo o texto original."
      className={cn(
        "break-words border border-amber-400/20 bg-amber-400/[0.06] font-mono text-amber-100/90",
        display ? "my-2 block w-full overflow-x-auto rounded-lg px-3 py-2 text-xs" : "inline rounded px-1 py-0.5 text-[0.92em]",
        className,
      )}
    >
      {value}
    </code>
  );
}

export function MathInline({ value, className }: { value: string; className?: string }) {
  const html = useMemo(() => renderMathToHtml(value, false), [value]);
  if (!html) return <MathFallback value={value} display={false} className={className} />;
  return (
    <span
      className={cn("math-inline inline-block max-w-full overflow-x-auto overflow-y-hidden align-middle", className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

const MATH_HINT = /[\\/^_=+*×÷·√πθαβγλμσφωΔΣ∞²³¹⁰-⁹%]/;

/**
 * Renderiza um valor curto como matemática quando ele parece notação
 * (m/s², N·m, \theta), mas mantém palavras comuns (metros, radianos) como texto.
 */
export function MathValue({ value, className }: { value: string; className?: string }) {
  if (!value.trim()) return null;
  if (!MATH_HINT.test(value)) return <span className={className}>{value}</span>;
  return <MathInline value={value} className={className} />;
}

/** Equação em bloco, centralizada e com rolagem horizontal quando necessário. */
export function MathFormula({ expression, className }: { expression: string; className?: string }) {
  const html = useMemo(() => renderMathToHtml(expression, true), [expression]);
  if (!html) return <MathFallback value={expression} display className={className} />;
  return (
    <div
      className={cn(
        "math-display w-full max-w-full overflow-x-auto overflow-y-hidden rounded-lg bg-black/25 px-3 py-2 text-ink [&_.katex-display]:my-0",
        className,
      )}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

type RenderedPart =
  | { type: "text"; value: string; display: false }
  | { type: "math"; value: string; display: boolean; html: string | null };

/** Renderiza texto com fórmulas inline ($...$) e em bloco ($$...$$ ou \[...\]). */
export function MathText({ text, className }: { text: string; className?: string }) {
  const parts = useMemo<RenderedPart[]>(
    () =>
      splitMathText(text).map((part) =>
        part.type === "math"
          ? { type: "math", value: part.value, display: part.display, html: renderMathToHtml(part.value, part.display) }
          : { type: "text", value: part.value, display: false },
      ),
    [text],
  );

  if (!parts.some((part) => part.type === "math")) {
    return <span className={className}>{text}</span>;
  }

  return (
    <span className={className}>
      {parts.map((part, index) => {
        if (part.type === "text") return <span key={index}>{part.value}</span>;
        if (!part.html) return <MathFallback key={index} value={part.value} display={part.display} />;
        return (
          <span
            key={index}
            className={
              part.display
                ? "math-display my-3 block w-full max-w-full overflow-x-auto text-center"
                : "math-inline inline-block max-w-full overflow-x-auto overflow-y-hidden align-middle"
            }
            dangerouslySetInnerHTML={{ __html: part.html }}
          />
        );
      })}
    </span>
  );
}
