"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { CheckCircle2, Clock3, CornerDownRight, Play } from "lucide-react";
import { formatTime } from "@/lib/client/api";

export type LessonSidebarSibling = {
  id: string;
  title: string;
  position: number;
  durationSec: number | null;
  importStatus: string;
  parentLessonId?: string | null;
};

export type LessonSidebarProgress = {
  positionSec: number;
  percent: number;
  completed: boolean;
};

export type LessonSidebarSection = {
  source: LessonSidebarSibling;
  examples: LessonSidebarSibling[];
};

// Evita o aviso de useLayoutEffect durante o SSR, mas preserva a restauração
// antes da pintura no cliente (sem "flash" da lista no topo).
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function SiblingRow({ sibling, activeId, progress, number, compact = false, activeRef }: {
  sibling: LessonSidebarSibling;
  activeId: string;
  progress?: LessonSidebarProgress;
  number: string;
  compact?: boolean;
  activeRef?: RefObject<HTMLAnchorElement | null>;
}) {
  const active = sibling.id === activeId;
  return (
    <Link
      href={`/assistir/${sibling.id}`}
      ref={active ? activeRef : undefined}
      className={`flex items-center gap-3 rounded-xl px-3 py-2.5 transition ${active ? "bg-brand-500/12 text-white" : "text-ink-muted hover:bg-white/5 hover:text-ink"}`}
    >
      <span className={`grid shrink-0 place-items-center rounded-lg ${compact ? "h-7 w-7" : "h-8 w-8"} text-[11px] font-bold ${progress?.completed ? "bg-emerald-500/15 text-emerald-300" : active ? "bg-brand-500/20 text-brand-200" : "bg-white/5 text-ink-faint"}`}>
        {progress?.completed ? <CheckCircle2 className="h-4 w-4" /> : compact ? <CornerDownRight className="h-3.5 w-3.5" /> : number}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate ${compact ? "text-[11px]" : "text-xs"} font-medium`}>{sibling.title}</span>
        <span className="mt-0.5 flex items-center gap-1 text-[10px] text-ink-faint"><Clock3 className="h-3 w-3" /> {formatTime(sibling.durationSec)}{progress && !progress.completed && progress.percent > 0 && <span className="ml-1 text-brand-300">· {Math.round(progress.percent)}%</span>}</span>
      </span>
      {active && <Play className="h-3.5 w-3.5 fill-current text-brand-300" />}
    </Link>
  );
}

export function LessonSidebarList({
  moduleId,
  sections,
  activeId,
  progressByLesson,
}: {
  moduleId: string;
  sections: LessonSidebarSection[];
  activeId: string;
  progressByLesson: Record<string, LessonSidebarProgress>;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLAnchorElement | null>(null);
  const restoredKeyRef = useRef<string | null>(null);
  const scrollFrameRef = useRef<number | null>(null);
  const latestScrollRef = useRef(0);
  const storageKey = `lesson-sidebar-scroll:${moduleId}`;

  const readSavedScroll = (): number | null => {
    try {
      const raw = window.sessionStorage.getItem(storageKey);
      if (raw === null) return null;
      const value = Number(raw);
      return Number.isFinite(value) && value >= 0 ? value : null;
    } catch {
      return null;
    }
  };

  const writeScroll = (top: number) => {
    try {
      window.sessionStorage.setItem(storageKey, String(top));
    } catch {
      // sessionStorage pode estar indisponível (modo privado); não quebrar a navegação.
    }
  };

  // Agrupa várias gravações num único frame: evita gravar no sessionStorage a
  // cada evento de scroll, que dispara dezenas de vezes por segundo.
  const scheduleScrollWrite = (top: number) => {
    latestScrollRef.current = top;
    if (scrollFrameRef.current !== null) return;
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      writeScroll(latestScrollRef.current);
    });
  };

  // Ajusta apenas o container interno, nunca o documento.
  const ensureActiveVisible = () => {
    const container = scrollRef.current;
    const active = activeRef.current;
    if (!container || !active) return;
    const margin = 8;
    const containerRect = container.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (activeRect.top < containerRect.top + margin) {
      container.scrollTop -= containerRect.top + margin - activeRect.top;
    } else if (activeRect.bottom > containerRect.bottom - margin) {
      container.scrollTop += activeRect.bottom - (containerRect.bottom - margin);
    }
  };

  // Restaura a posição no mount (uma vez por módulo) e garante que a aula ativa
  // esteja visível após cada troca de aula, mesmo que o container seja reutilizado.
  useIsomorphicLayoutEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    if (restoredKeyRef.current !== storageKey) {
      restoredKeyRef.current = storageKey;
      const saved = readSavedScroll();
      container.scrollTop = saved ?? 0;
    }
    ensureActiveVisible();
  }, [storageKey, activeId]);

  // Cleanup de layout: roda de forma síncrona antes de o React remover o nó do
  // DOM. Um cleanup passivo (useEffect) leria scrollTop = 0 do nó desanexado e
  // poderia sobrescrever o valor recém-restaurado pela próxima página.
  useIsomorphicLayoutEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    return () => {
      if (scrollFrameRef.current !== null) {
        window.cancelAnimationFrame(scrollFrameRef.current);
        scrollFrameRef.current = null;
      }
      writeScroll(container.scrollTop);
    };
  }, [storageKey]);

  return (
    <div
      ref={scrollRef}
      onScroll={(event) => scheduleScrollWrite(event.currentTarget.scrollTop)}
      className="max-h-[55vh] overflow-y-auto overscroll-contain p-2 sm:max-h-[60vh]"
    >
      {sections.map(({ source, examples }, index) => (
        <div key={source.id} className="border-b border-surface-border/50 pb-1 last:border-b-0">
          <SiblingRow
            sibling={source}
            activeId={activeId}
            progress={progressByLesson[source.id]}
            number={String(index + 1).padStart(2, "0")}
            activeRef={activeRef}
          />
          {examples.length > 0 && (
            <div className="ml-5 border-l border-brand-500/25 pl-1">
              {examples.map((example) => (
                <SiblingRow
                  key={example.id}
                  sibling={example}
                  activeId={activeId}
                  progress={progressByLesson[example.id]}
                  number=""
                  compact
                  activeRef={activeRef}
                />
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
