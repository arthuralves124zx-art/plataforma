"use client";

import { Play, Sparkles, TriangleAlert } from "lucide-react";
import { formatTime } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { Provenance, TimeRef } from "@/lib/ai/material-schema";
import { PROVENANCE_LABEL } from "./material-types";

export function SeekButton({
  time,
  onSeek,
  label = "Ir para",
  compact = false,
  className,
}: {
  time: TimeRef | null | undefined;
  onSeek: (seconds: number) => void;
  label?: string;
  compact?: boolean;
  className?: string;
}) {
  if (!time || !Number.isFinite(time.startSec)) return null;
  const text = `${label} ${time.approximate ? "≈" : ""}${formatTime(time.startSec)}`;
  return (
    <button
      type="button"
      onClick={() => onSeek(time.startSec)}
      title={
        time.approximate
          ? `Posição aproximada (${formatTime(time.startSec)}). O trecho real começa em ${formatTime(time.startSec)}.`
          : `Assistir a este trecho a partir de ${formatTime(time.startSec)}`
      }
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border border-brand-500/25 bg-brand-500/10 font-semibold text-brand-200 transition hover:border-brand-400/50 hover:bg-brand-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400/60",
        compact ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-1 text-[11px]",
        className,
      )}
    >
      <Play className="h-2.5 w-2.5 fill-current" aria-hidden />
      {text}
    </button>
  );
}

export function ProvenanceBadge({ provenance }: { provenance: Provenance }) {
  if (provenance === "lesson") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-aqua-400/25 bg-aqua-400/10 px-2 py-0.5 text-[10px] font-semibold text-aqua-300">
        <span className="h-1.5 w-1.5 rounded-full bg-aqua-400" aria-hidden />
        {PROVENANCE_LABEL[provenance]}
      </span>
    );
  }
  if (provenance === "exam_complement") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
        <TriangleAlert className="h-2.5 w-2.5" aria-hidden />
        {PROVENANCE_LABEL[provenance]}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-brand-500/25 bg-brand-500/10 px-2 py-0.5 text-[10px] font-semibold text-brand-200">
      <Sparkles className="h-2.5 w-2.5" aria-hidden />
      {PROVENANCE_LABEL[provenance]}
    </span>
  );
}
