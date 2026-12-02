"use client";

import katex from "katex";
import { useMemo } from "react";
import { cn } from "@/lib/cn";

function renderTex(expression: string, displayMode: boolean): string | null {
  const trimmed = expression.trim().replace(/^\$+|\$+$/g, "").trim();
  if (!trimmed) return null;
  try {
    return katex.renderToString(trimmed, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      output: "html",
    });
  } catch {
    return null;
  }
}

export function MathFormula({ expression, className }: { expression: string; className?: string }) {
  const html = useMemo(() => renderTex(expression, true), [expression]);
  if (!html) {
    return (
      <code className={cn("block overflow-x-auto rounded-lg bg-black/30 px-3 py-2 text-xs text-aqua-200", className)}>
        {expression}
      </code>
    );
  }
  return (
    <div
      className={cn("overflow-x-auto rounded-lg bg-black/25 px-3 py-2 text-ink [&_.katex]:text-[1.02rem]", className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

type Part = { type: "text"; value: string } | { type: "math"; value: string; display: boolean };

function splitMath(text: string): Part[] {
  const parts: Part[] = [];
  const pattern = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    parts.push({ type: "math", value: (match[1] ?? match[2] ?? "").trim(), display: Boolean(match[1]) });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) parts.push({ type: "text", value: text.slice(lastIndex) });
  return parts;
}

/** Renderiza texto com fórmulas inline ($...$) e em bloco ($$...$$). */
export function MathText({ text, className }: { text: string; className?: string }) {
  const parts = useMemo(() => splitMath(text), [text]);
  if (!parts.some((part) => part.type === "math")) {
    return <span className={className}>{text}</span>;
  }
  return (
    <span className={className}>
      {parts.map((part, index) => {
        if (part.type === "text") return <span key={index}>{part.value}</span>;
        const html = renderTex(part.value, part.display);
        if (!html) return <code key={index}>{part.value}</code>;
        return (
          <span
            key={index}
            className={part.display ? "my-2 block overflow-x-auto" : "inline-block align-middle"}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </span>
  );
}
