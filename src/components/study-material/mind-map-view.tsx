"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, GitBranch } from "lucide-react";
import { cn } from "@/lib/cn";
import type { MindMapNode, StudyMindMap } from "@/lib/ai/material-schema";
import { indexMindMap, mindMapPath, relatedMindMapNodes } from "@/lib/ai/mind-map-nav";
import { MathText } from "./math-text";
import { SeekButton } from "./seek-button";
import { FavoriteStar, SourceBadge } from "./study-actions";

const KIND_LABEL: Record<MindMapNode["kind"], string> = {
  root: "Aula",
  topic: "Assunto",
  concept: "Conceito",
  formula: "Fórmula",
  detail: "Detalhe",
};

const KIND_DOT: Record<MindMapNode["kind"], string> = {
  root: "bg-brand-300",
  topic: "bg-brand-400",
  concept: "bg-aqua-400",
  formula: "bg-amber-400",
  detail: "bg-ink-faint",
};

function displayLabel(label: string) {
  return label.replace(/\s*\|\s*#\s*\d+\s*$/, "").trim() || label;
}

function branchCount(count: number) {
  return `${count} ${count === 1 ? "ramo" : "ramos"}`;
}

export function MindMapView({
  mindMap,
  onSeek,
  onOpenReference,
  lessonTitle,
  onSeekNode,
  isFavorite,
  onToggleFavorite,
}: {
  mindMap: StudyMindMap;
  onSeek: (seconds: number) => void;
  onOpenReference: (ref: { type: "topic" | "concept" | "formula"; id: string }) => void;
  lessonTitle: string;
  onSeekNode?: (lessonId: string, seconds: number) => void;
  isFavorite?: (kind: string, id: string) => boolean;
  onToggleFavorite?: (item: { kind: string; id: string; label: string; lessonId?: string; startSec?: number }) => void;
}) {
  const index = useMemo(() => indexMindMap(mindMap.root), [mindMap.root]);
  const [focusId, setFocusId] = useState(mindMap.root.id);

  useEffect(() => {
    setFocusId(mindMap.root.id);
  }, [mindMap.root]);

  const focus = index.nodeById.get(focusId) ?? mindMap.root;
  const path = useMemo(() => mindMapPath(index, focus.id), [index, focus.id]);
  const parent = path.length > 1 ? path[path.length - 2] : null;
  const related = useMemo(
    () => relatedMindMapNodes(mindMap, index, focus.id),
    [mindMap, index, focus.id],
  );

  const selectedSeek =
    focus.source && onSeekNode
      ? (seconds: number) => onSeekNode(focus.source!.lessonId, seconds)
      : onSeek;
  const selectedKind =
    focus.ref?.type === "concept" ? "concept" : focus.ref?.type === "formula" ? "formula" : "topic";

  const nodeLabel = (node: MindMapNode) => displayLabel(node.kind === "root" ? lessonTitle : node.label);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-display text-base font-semibold text-ink">
            <GitBranch className="h-4 w-4 text-brand-300" /> Mapa mental
          </h3>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-muted">
            Navegue por níveis: cada nível mostra um ramo e seus filhos. Clique para descer e use o caminho acima para voltar.
          </p>
        </div>
        {parent && (
          <button
            type="button"
            onClick={() => setFocusId(parent.id)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-surface-border px-2.5 py-1.5 text-[11px] font-medium text-ink-muted transition-colors hover:border-ink-faint/50 hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Voltar
          </button>
        )}
      </div>

      <nav aria-label="Caminho do mapa mental" className="flex flex-wrap items-center gap-1">
        {path.map((node, index) => {
          const current = index === path.length - 1;
          return (
            <span key={node.id} className="inline-flex items-center gap-1">
              {index > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-ink-faint" />}
              <button
                type="button"
                onClick={() => setFocusId(node.id)}
                aria-current={current ? "true" : undefined}
                className={cn(
                  "max-w-[13rem] truncate rounded px-1 py-0.5 text-[11px] transition-colors",
                  current ? "font-medium text-ink" : "text-ink-muted hover:text-ink",
                )}
              >
                {nodeLabel(node)}
              </button>
            </span>
          );
        })}
      </nav>

      <div className="rounded-2xl border border-surface-border bg-canvas/40 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] text-ink-faint">
              <span className={cn("h-1.5 w-1.5 rounded-full", KIND_DOT[focus.kind])} />
              {KIND_LABEL[focus.kind]}
            </p>
            <h4 className="mt-1.5 font-display text-base font-semibold leading-snug text-ink">
              <MathText text={nodeLabel(focus)} />
            </h4>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {focus.source && <SourceBadge source={focus.source} compact />}
            {focus.ref && (
              <button
                type="button"
                onClick={() => onOpenReference(focus.ref!)}
                className="inline-flex items-center gap-1.5 rounded-full border border-surface-border px-2.5 py-1 text-[10px] font-semibold text-ink-muted transition hover:border-brand-500/40 hover:text-ink"
              >
                Abrir no material <ChevronRight className="h-3 w-3" />
              </button>
            )}
            <SeekButton time={focus.time} onSeek={selectedSeek} />
            {focus.ref && (
              <FavoriteStar
                active={isFavorite?.(selectedKind, focus.ref.id)}
                onClick={onToggleFavorite
                  ? () => onToggleFavorite({
                      kind: selectedKind,
                      id: focus.ref!.id,
                      label: focus.label,
                      lessonId: focus.source?.lessonId,
                      startSec: focus.time?.startSec,
                    })
                  : undefined}
              />
            )}
          </div>
        </div>

        {focus.children.length > 0 ? (
          <div className="mt-4">
            <p className="mb-2 text-[11px] text-ink-faint">{branchCount(focus.children.length)} neste nível</p>
            <ul className="relative ml-1.5 space-y-2 border-l border-surface-border/70 pl-4">
              {focus.children.map((child) => (
                <li key={child.id} className="relative">
                  <span
                    aria-hidden
                    className="absolute -left-[17px] top-1/2 h-px w-4 -translate-y-1/2 bg-surface-border/70"
                  />
                  <button
                    type="button"
                    onClick={() => setFocusId(child.id)}
                    className="group flex w-full items-center gap-3 rounded-xl border border-surface-border/70 bg-surface/50 px-3.5 py-2.5 text-left transition-colors hover:border-brand-500/40 hover:bg-surface"
                  >
                    <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", KIND_DOT[child.kind])} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm leading-snug text-ink">
                        <MathText text={displayLabel(child.label)} />
                      </span>
                      <span className="mt-0.5 block text-[11px] text-ink-faint">
                        {KIND_LABEL[child.kind]}
                        {child.children.length > 0 ? ` · ${branchCount(child.children.length)}` : ""}
                      </span>
                    </span>
                    {child.children.length > 0 && (
                      <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint transition-transform group-hover:translate-x-0.5" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mt-3 text-xs text-ink-muted">Este é o fim deste ramo. A explicação está logo abaixo.</p>
        )}
      </div>

      <div className="rounded-2xl border border-surface-border bg-surface/50 p-4">
        <p className="text-[11px] text-ink-faint">Explicação</p>
        {focus.detail ? (
          <MathText
            text={focus.detail}
            className="mt-1.5 block whitespace-pre-line text-sm leading-relaxed text-ink-muted"
          />
        ) : (
          <p className="mt-1.5 text-sm text-ink-muted">
            {focus.children.length > 0
              ? "Escolha um dos ramos acima para ver os detalhes."
              : "Este nó não tem explicação própria. Volte ao nível anterior."}
          </p>
        )}

        {related.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-surface-border/70 pt-3">
            <span className="text-[11px] text-ink-faint">Relacionado:</span>
            {related.map((node) => (
              <button
                key={node.id}
                type="button"
                onClick={() => setFocusId(node.id)}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-surface-border bg-white/[0.03] px-2.5 py-1 text-[11px] text-ink-muted transition-colors hover:border-brand-500/40 hover:text-ink"
              >
                <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", KIND_DOT[node.kind])} />
                <span className="truncate">{displayLabel(node.label)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
