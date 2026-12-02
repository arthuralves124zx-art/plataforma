"use client";

import { BookOpen, Star } from "lucide-react";
import type { StudySourceRef } from "@/lib/ai/material-schema";
import { cn } from "@/lib/cn";

/** Aula de origem de um item consolidado da Central de Estudos. */
export function SourceBadge({
  source,
  compact = false,
  className,
}: {
  source: StudySourceRef | null | undefined;
  compact?: boolean;
  className?: string;
}) {
  if (!source?.lessonTitle) return null;
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-full border border-aqua-400/20 bg-aqua-400/[0.07] font-semibold text-aqua-200/90",
        compact ? "px-1.5 py-0.5 text-[9px]" : "px-2 py-0.5 text-[10px]",
        className,
      )}
      title={`Aula de origem: ${source.lessonTitle}`}
    >
      <BookOpen className="h-2.5 w-2.5 shrink-0" aria-hidden />
      <span className="truncate">{source.lessonTitle}</span>
    </span>
  );
}

export function FavoriteStar({
  active,
  onClick,
  label = "Favoritar",
  className,
}: {
  active?: boolean;
  onClick?: () => void;
  label?: string;
  className?: string;
}) {
  if (!onClick) return null;
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      aria-pressed={Boolean(active)}
      title={active ? "Remover dos favoritos" : label}
      className={cn(
        "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition",
        active
          ? "border-amber-400/45 bg-amber-400/15 text-amber-200"
          : "border-surface-border bg-white/[0.03] text-ink-faint hover:border-amber-400/35 hover:text-amber-200",
        className,
      )}
    >
      <Star className={cn("h-3 w-3", active && "fill-current")} aria-hidden />
    </button>
  );
}
