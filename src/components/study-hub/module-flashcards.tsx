"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Layers, RotateCcw, Shuffle, Star } from "lucide-react";
import type { ModuleFlashcardItem } from "@/lib/study-hub/types";
import { cn } from "@/lib/cn";
import { MathText } from "@/components/study-material/math-text";
import { SeekButton } from "@/components/study-material/seek-button";
import { SourceBadge } from "@/components/study-material/study-actions";

export function ModuleFlashcards({
  cards,
  seenKeys,
  onSeen,
  onSeek,
}: {
  cards: ModuleFlashcardItem[];
  seenKeys: string[];
  onSeen: (key: string) => void;
  onSeek: (lessonId: string, seconds: number) => void;
}) {
  const [lessonFilter, setLessonFilter] = useState<string>("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [order, setOrder] = useState<number[]>([]);
  const [position, setPosition] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const seen = useMemo(() => new Set(seenKeys), [seenKeys]);

  const lessons = useMemo(() => {
    const map = new Map<string, string>();
    for (const card of cards) map.set(card.source.lessonId, card.source.lessonTitle);
    return [...map.entries()];
  }, [cards]);

  const tags = useMemo(() => {
    const set = new Set<string>();
    for (const card of cards) for (const tag of card.tags) set.add(tag);
    return [...set].slice(0, 24);
  }, [cards]);

  const filtered = useMemo(
    () =>
      cards.filter(
        (card) =>
          (lessonFilter === "all" || card.source.lessonId === lessonFilter) &&
          (tagFilter === "all" || card.tags.includes(tagFilter)),
      ),
    [cards, lessonFilter, tagFilter],
  );

  useEffect(() => {
    setOrder(filtered.map((_, index) => index));
    setPosition(0);
    setFlipped(false);
  }, [filtered]);

  const safeOrder = useMemo(() => {
    const valid = order.filter((index) => index >= 0 && index < filtered.length);
    const missing = filtered.map((_, index) => index).filter((index) => !valid.includes(index));
    return [...valid, ...missing];
  }, [filtered, order]);

  const current = filtered.length ? filtered[safeOrder[Math.min(position, safeOrder.length - 1)]] : null;

  useEffect(() => {
    if (current?.key) onSeen(current.key);
    // Só marca quando o cartão exibido muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.key]);

  const seenInFilter = filtered.filter((card) => seen.has(card.key)).length;
  const progress = filtered.length ? Math.round((seenInFilter / filtered.length) * 100) : 0;

  const go = (delta: number) => {
    if (!filtered.length) return;
    setFlipped(false);
    setPosition((value) => {
      const next = value + delta;
      if (next < 0) return filtered.length - 1;
      if (next >= filtered.length) return 0;
      return next;
    });
  };

  const shuffle = () => {
    setOrder((currentOrder) => {
      const copy = [...currentOrder];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    });
    setPosition(0);
    setFlipped(false);
  };

  const reset = () => {
    setOrder(filtered.map((_, index) => index));
    setPosition(0);
    setFlipped(false);
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-ink">
            <Layers className="h-4 w-4 text-brand-300" /> Flashcards do módulo
          </h3>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-muted">
            Cartões já gerados pelo Assistente de Estudos em todas as aulas do módulo. Toque no cartão para virar.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={shuffle} className="inline-flex items-center gap-1 rounded-lg border border-surface-border px-2 py-1 text-[10px] font-semibold text-ink-muted transition hover:border-brand-500/30 hover:text-ink">
            <Shuffle className="h-3 w-3" /> Embaralhar
          </button>
          <button type="button" onClick={reset} className="inline-flex items-center gap-1 rounded-lg border border-surface-border px-2 py-1 text-[10px] font-semibold text-ink-muted transition hover:border-brand-500/30 hover:text-ink">
            <RotateCcw className="h-3 w-3" /> Reiniciar
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <select
          value={lessonFilter}
          onChange={(event) => setLessonFilter(event.target.value)}
          className="input max-w-full py-2 text-xs sm:max-w-xs"
          aria-label="Filtrar flashcards por aula"
        >
          <option value="all">Todas as aulas ({cards.length})</option>
          {lessons.map(([id, title]) => (
            <option key={id} value={id}>{title}</option>
          ))}
        </select>
        {tags.length > 0 && (
          <select
            value={tagFilter}
            onChange={(event) => setTagFilter(event.target.value)}
            className="input max-w-full py-2 text-xs sm:max-w-[220px]"
            aria-label="Filtrar flashcards por assunto"
          >
            <option value="all">Todos os assuntos</option>
            {tags.map((tag) => (
              <option key={tag} value={tag}>{tag}</option>
            ))}
          </select>
        )}
      </div>

      {!filtered.length ? (
        <p className="rounded-2xl border border-dashed border-surface-border px-4 py-10 text-center text-xs text-ink-muted">
          Nenhum flashcard para este filtro.
        </p>
      ) : (
        <div
          className="space-y-3"
          tabIndex={0}
          onKeyDown={(event) => {
            if ((event.target as HTMLElement).closest("select")) return;
            if (event.key === "ArrowRight") go(1);
            else if (event.key === "ArrowLeft") go(-1);
            else if (event.key === " " || event.key === "Enter") {
              event.preventDefault();
              setFlipped((value) => !value);
            }
          }}
          aria-label="Baralho de flashcards do módulo. Use as setas para navegar e espaço para virar."
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
            <span>Cartão {position + 1} de {filtered.length}</span>
            <span className="inline-flex items-center gap-1 text-ink-faint"><Star className="h-3 w-3" /> {seenInFilter} de {filtered.length} consultados ({progress}%)</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/8">
            <div className="h-full rounded-full bg-brand-gradient transition-all duration-300" style={{ width: `${progress}%` }} />
          </div>

          {current && (
            <>
              <div
                className={cn(
                  "flex min-h-56 w-full flex-col items-stretch rounded-2xl border p-5 text-left transition-all duration-200",
                  flipped
                    ? "border-aqua-400/35 bg-aqua-400/[0.06] shadow-[0_18px_50px_-30px_rgba(34,211,238,.55)]"
                    : "border-surface-border bg-surface/60 hover:border-brand-500/35",
                )}
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-ink-faint">
                    {flipped ? "Resposta" : "Pergunta"}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <SourceBadge source={current.source} compact />
                    <SeekButton time={current.time} onSeek={(seconds) => onSeek(current.source.lessonId, seconds)} compact label="Ouça" />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setFlipped((value) => !value)}
                  className="flex flex-1 flex-col items-stretch text-left"
                  aria-expanded={flipped}
                  aria-label={flipped ? "Ver a pergunta do cartão" : "Revelar a resposta do cartão"}
                >
                  <MathText
                    text={flipped ? current.back : current.front}
                    className={cn("block flex-1 leading-relaxed", flipped ? "text-sm text-ink" : "font-display text-base font-semibold text-ink")}
                  />
                  {!flipped && current.hint && (
                    <p className="mt-3 text-[11px] italic leading-relaxed text-ink-faint">
                      Dica: <MathText text={current.hint} />
                    </p>
                  )}
                  <p className={cn("mt-4 text-[10px] font-semibold uppercase tracking-wider", flipped ? "text-aqua-300" : "text-ink-faint")}>
                    {flipped ? "Clique para ver a pergunta" : "Clique para revelar a resposta"}
                  </p>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button type="button" onClick={() => go(-1)} className="inline-flex items-center gap-1.5 rounded-xl border border-surface-border px-3 py-2 text-xs font-semibold text-ink-muted transition hover:border-brand-500/35 hover:text-ink">
                  <ChevronLeft className="h-4 w-4" /> Anterior
                </button>
                <button type="button" onClick={() => setFlipped((value) => !value)} className="inline-flex items-center gap-1.5 rounded-xl border border-brand-500/30 bg-brand-500/10 px-3 py-2 text-xs font-semibold text-brand-200 transition hover:bg-brand-500/20">
                  Virar cartão
                </button>
                <button type="button" onClick={() => go(1)} className="inline-flex items-center gap-1.5 rounded-xl border border-surface-border px-3 py-2 text-xs font-semibold text-ink-muted transition hover:border-brand-500/35 hover:text-ink">
                  Próximo <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              {current.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {current.tags.map((tag) => (
                    <span key={tag} className="rounded-full border border-surface-border bg-white/5 px-2 py-0.5 text-[10px] text-ink-faint">{tag}</span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
