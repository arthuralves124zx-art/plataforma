"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Expand,
  GitBranch,
  Maximize2,
  Minus,
  Plus,
  Shrink,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/cn";
import type { MindMapNode, StudyMindMap } from "@/lib/ai/material-schema";
import { MathText } from "./math-text";
import { SeekButton } from "./seek-button";
import { FavoriteStar, SourceBadge } from "./study-actions";

const NODE_W = 176;
const NODE_H = 56;
const GAP_X = 76;
const GAP_Y = 14;
const PAD = 24;

type Positioned = {
  node: MindMapNode;
  depth: number;
  x: number;
  y: number;
  centerY: number;
};

type Layout = {
  nodes: Positioned[];
  edges: { from: Positioned; to: Positioned }[];
  width: number;
  height: number;
};

function nodeColor(kind: MindMapNode["kind"], depth: number) {
  if (kind === "root") return "border-brand-400/60 bg-brand-gradient text-white shadow-[0_12px_36px_-20px_rgba(139,112,255,.9)]";
  if (kind === "concept") return "border-aqua-400/35 bg-aqua-500/10 text-aqua-100";
  if (kind === "formula") return "border-amber-500/35 bg-amber-500/10 text-amber-100";
  if (kind === "detail") return "border-surface-border bg-surface/85 text-ink-muted";
  return depth === 1
    ? "border-brand-500/40 bg-brand-500/10 text-brand-100"
    : "border-surface-border bg-surface/85 text-ink";
}

function collectCollapsible(node: MindMapNode, depth = 0, ids: string[] = []): string[] {
  if (depth >= 2 && node.children.length) ids.push(node.id);
  for (const child of node.children) collectCollapsible(child, depth + 1, ids);
  return ids;
}

function collectAll(node: MindMapNode, ids: string[] = []): string[] {
  if (node.children.length) ids.push(node.id);
  for (const child of node.children) collectAll(child, ids);
  return ids;
}

function computeLayout(root: MindMapNode, collapsed: Set<string>): Layout {
  const nodes: Positioned[] = [];
  const positions = new Map<string, Positioned>();

  const visibleChildren = (node: MindMapNode) => (collapsed.has(node.id) ? [] : node.children);

  const measure = (node: MindMapNode): number => {
    const children = visibleChildren(node);
    if (!children.length) return NODE_H;
    return children.reduce((total, child) => total + measure(child), 0) + GAP_Y * (children.length - 1);
  };

  const place = (node: MindMapNode, depth: number, top: number) => {
    const children = visibleChildren(node);
    const height = measure(node);
    const centerY = top + height / 2;
    const positioned: Positioned = {
      node,
      depth,
      x: PAD + depth * (NODE_W + GAP_X),
      y: centerY - NODE_H / 2,
      centerY,
    };
    nodes.push(positioned);
    positions.set(node.id, positioned);

    let cursor = top;
    for (const child of children) {
      place(child, depth + 1, cursor);
      cursor += measure(child) + GAP_Y;
    }
  };

  place(root, 0, PAD);

  const edges: Layout["edges"] = [];
  for (const positioned of nodes) {
    for (const child of visibleChildren(positioned.node)) {
      const childPosition = positions.get(child.id);
      if (childPosition) edges.push({ from: positioned, to: childPosition });
    }
  }

  const maxX = Math.max(...nodes.map((node) => node.x + NODE_W), NODE_W);
  const maxY = Math.max(...nodes.map((node) => node.y + NODE_H), NODE_H);
  return { nodes, edges, width: maxX + PAD, height: maxY + PAD };
}

function curve(from: Positioned, to: Positioned): string {
  const x1 = from.x + NODE_W;
  const y1 = from.centerY;
  const x2 = to.x;
  const y2 = to.centerY;
  const mid = Math.max(28, (x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + mid} ${y1}, ${x2 - mid} ${y2}, ${x2} ${y2}`;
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
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(collectCollapsible(mindMap.root)));
  const [selectedId, setSelectedId] = useState<string | null>(mindMap.root.id);
  const [zoom, setZoom] = useState(1);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  useEffect(() => {
    setCollapsed(new Set(collectCollapsible(mindMap.root)));
    setSelectedId(mindMap.root.id);
    setZoom(1);
  }, [mindMap.root]);

  const layout = useMemo(() => computeLayout(mindMap.root, collapsed), [mindMap.root, collapsed]);
  const nodeById = useMemo(() => new Map(layout.nodes.map((node) => [node.node.id, node])), [layout.nodes]);
  const selected = selectedId ? nodeById.get(selectedId)?.node ?? null : null;

  const crossLinks = useMemo(
    () =>
      mindMap.crossLinks
        .map((link) => {
          const from = nodeById.get(link.from);
          const to = nodeById.get(link.to);
          return from && to ? { ...link, from, to } : null;
        })
        .filter((link): link is NonNullable<typeof link> => Boolean(link)),
    [mindMap.crossLinks, nodeById],
  );

  const toggle = (node: MindMapNode) => {
    if (!node.children.length) return;
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(node.id)) next.delete(node.id);
      else next.add(node.id);
      return next;
    });
  };

  const selectedSeek =
    selected?.source && onSeekNode
      ? (seconds: number) => onSeekNode(selected.source!.lessonId, seconds)
      : onSeek;
  const selectedKind = selected?.ref?.type === "concept" ? "concept" : selected?.ref?.type === "formula" ? "formula" : "topic";

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-ink">
            <GitBranch className="h-4 w-4 text-brand-300" /> Mapa mental
          </h3>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-muted">
            Estrutura visual da aula. Expanda os ramos, arraste para navegar e clique em um nó para ver a explicação e ir ao vídeo.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCollapsed(new Set())}
            className="inline-flex items-center gap-1 rounded-lg border border-surface-border px-2 py-1 text-[10px] font-semibold text-ink-muted transition hover:border-brand-500/35 hover:text-ink"
          >
            <Expand className="h-3 w-3" /> Expandir tudo
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(new Set(collectAll(mindMap.root)))}
            className="inline-flex items-center gap-1 rounded-lg border border-surface-border px-2 py-1 text-[10px] font-semibold text-ink-muted transition hover:border-brand-500/35 hover:text-ink"
          >
            <Shrink className="h-3 w-3" /> Recolher
          </button>
          <div className="flex items-center gap-1 rounded-lg border border-surface-border px-1 py-0.5">
            <button
              type="button"
              onClick={() => setZoom((value) => Math.max(0.6, Number((value - 0.1).toFixed(2))))}
              className="grid h-6 w-6 place-items-center rounded-md text-ink-muted transition hover:bg-white/5 hover:text-ink"
              aria-label="Diminuir zoom"
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="w-9 text-center text-[10px] font-semibold text-ink-faint">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              onClick={() => setZoom((value) => Math.min(1.6, Number((value + 0.1).toFixed(2))))}
              className="grid h-6 w-6 place-items-center rounded-md text-ink-muted transition hover:bg-white/5 hover:text-ink"
              aria-label="Aumentar zoom"
            >
              <Plus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="grid h-6 w-6 place-items-center rounded-md text-ink-muted transition hover:bg-white/5 hover:text-ink"
              aria-label="Redefinir zoom"
              title="Redefinir zoom"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-surface-border bg-canvas/40 px-3 py-2 text-[10px] text-ink-faint">
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-brand-400" /> Assunto principal</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-aqua-400" /> Conceito</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400" /> Fórmula</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-ink-faint" /> Detalhe</span>
        <span className="ml-auto hidden items-center gap-1 sm:inline-flex"><Sparkles className="h-3 w-3" /> Clique nos nós para navegar</span>
      </div>

      <div
        ref={scrollerRef}
        className="relative h-[460px] cursor-grab touch-pan-x touch-pan-y overflow-auto overscroll-contain rounded-2xl border border-surface-border bg-[radial-gradient(ellipse_at_top_left,rgba(115,85,246,.08),transparent_60%)] active:cursor-grabbing sm:h-[540px]"
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest("button")) return;
          const scroller = scrollerRef.current;
          if (!scroller) return;
          dragRef.current = {
            x: event.clientX,
            y: event.clientY,
            left: scroller.scrollLeft,
            top: scroller.scrollTop,
          };
          scroller.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          const scroller = scrollerRef.current;
          if (!drag || !scroller) return;
          scroller.scrollLeft = drag.left - (event.clientX - drag.x);
          scroller.scrollTop = drag.top - (event.clientY - drag.y);
        }}
        onPointerUp={(event) => {
          dragRef.current = null;
          scrollerRef.current?.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
      >
        <div style={{ width: layout.width * zoom, height: layout.height * zoom }}>
          <div
            className="relative"
            style={{ width: layout.width, height: layout.height, transform: `scale(${zoom})`, transformOrigin: "top left" }}
          >
            <svg
              width={layout.width}
              height={layout.height}
              className="pointer-events-none absolute inset-0"
              aria-hidden
            >
              {layout.edges.map((edge, index) => (
                <path
                  key={`edge-${index}`}
                  d={curve(edge.from, edge.to)}
                  fill="none"
                  stroke="rgba(139,112,255,.38)"
                  strokeWidth={1.5}
                />
              ))}
              {crossLinks.map((link, index) => {
                const x1 = link.from.x + NODE_W;
                const y1 = link.from.centerY;
                const x2 = link.to.x;
                const y2 = link.to.centerY;
                const midX = (x1 + x2) / 2;
                const midY = (y1 + y2) / 2;
                return (
                  <g key={`cross-${index}`}>
                    <path
                      d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke="rgba(34,211,238,.48)"
                      strokeWidth={1.2}
                      strokeDasharray="5 5"
                    />
                    <circle cx={midX} cy={midY} r={2.2} fill="rgba(34,211,238,.8)" />
                    <title>{link.label}</title>
                  </g>
                );
              })}
            </svg>

            {layout.nodes.map((positioned) => {
              const { node, depth } = positioned;
              const hasChildren = node.children.length > 0;
              const isCollapsed = collapsed.has(node.id);
              const isSelected = selectedId === node.id;
              return (
                <div
                  key={node.id}
                  className="group absolute"
                  style={{ left: positioned.x, top: positioned.y, width: NODE_W, height: NODE_H }}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedId(node.id)}
                    aria-expanded={hasChildren ? !isCollapsed : undefined}
                    className={cn(
                      "flex h-full w-full items-center gap-1.5 rounded-xl border px-2.5 pr-7 text-left transition-all duration-150",
                      nodeColor(node.kind, depth),
                      isSelected && "ring-2 ring-brand-300/70 ring-offset-1 ring-offset-canvas",
                      "hover:brightness-110",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          "block truncate font-semibold leading-tight",
                          node.kind === "root" ? "text-xs" : node.kind === "detail" ? "text-[10px]" : "text-[11px]",
                        )}
                        title={node.label}
                      >
                        <MathText text={node.label} />
                      </span>
                      {node.kind !== "detail" && (
                        <span className={cn("mt-0.5 block truncate text-[9px]", node.kind === "root" ? "text-white/70" : "text-ink-faint")}>
                          {node.kind === "root" ? "Aula" : node.kind === "topic" ? "Assunto" : node.kind === "concept" ? "Conceito" : "Fórmula"}
                        </span>
                      )}
                    </span>
                  </button>
                  {hasChildren && (
                    <button
                      type="button"
                      onClick={() => toggle(node)}
                      className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-md bg-black/25 text-current transition hover:bg-black/45"
                      aria-label={isCollapsed ? "Expandir ramo" : "Recolher ramo"}
                    >
                      {isCollapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {selected && (
        <div className="rounded-2xl border border-brand-500/25 bg-surface/60 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-brand-300">
                {selected.kind === "root" ? lessonTitle : selected.kind === "detail" ? "Detalhe do mapa" : "Explicação do nó"}
              </p>
              <h4 className="mt-1 font-display text-sm font-bold text-ink"><MathText text={selected.label} /></h4>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {selected.source && <SourceBadge source={selected.source} compact />}
              {selected.ref && (
                <button
                  type="button"
                  onClick={() => onOpenReference(selected.ref!)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-surface-border px-2.5 py-1 text-[10px] font-semibold text-ink-muted transition hover:border-brand-500/40 hover:text-ink"
                >
                  Abrir no material <ChevronRight className="h-3 w-3" />
                </button>
              )}
              <SeekButton time={selected.time} onSeek={selectedSeek} />
              {selected.ref && (
                <FavoriteStar
                  active={isFavorite?.(selectedKind, selected.ref.id)}
                  onClick={onToggleFavorite
                    ? () => onToggleFavorite({
                        kind: selectedKind,
                        id: selected.ref!.id,
                        label: selected.label,
                        lessonId: selected.source?.lessonId,
                        startSec: selected.time?.startSec,
                      })
                    : undefined}
                />
              )}
            </div>
          </div>
          {selected.detail ? (
            <MathText text={selected.detail} className="mt-2 block whitespace-pre-line text-xs leading-relaxed text-ink-muted" />
          ) : (
            <p className="mt-2 text-xs text-ink-faint">Selecione outro nó para ver a explicação correspondente.</p>
          )}
          {selected.children.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {selected.children.slice(0, 12).map((child) => (
                <button
                  key={child.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(child.id);
                    setCollapsed((current) => {
                      const next = new Set(current);
                      next.delete(selected.id);
                      return next;
                    });
                  }}
                  className="rounded-full border border-surface-border bg-white/5 px-2 py-0.5 text-[10px] text-ink-muted transition hover:border-brand-500/35 hover:text-ink"
                >
                  {child.label.length > 34 ? `${child.label.slice(0, 31)}…` : child.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
