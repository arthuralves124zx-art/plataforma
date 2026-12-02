"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  FileText,
  GitBranch,
  Layers,
  Lightbulb,
  ListChecks,
  Loader2,
  RefreshCw,
  ScrollText,
  Sigma,
  TriangleAlert,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { formatTime } from "@/lib/client/api";
import type { MindMapNode } from "@/lib/ai/material-schema";
import {
  ConceptsView,
  ExamPointsView,
  FlashcardsView,
  FormulasView,
  ReviewView,
  SummaryView,
} from "./material-views";
import { MindMapView } from "./mind-map-view";
import { MathText } from "./math-text";
import type { StudyMaterialView } from "./material-types";

type TabId = "summary" | "concepts" | "formulas" | "examPoints" | "mindMap" | "review" | "flashcards";

const TABS: { id: TabId; label: string; icon: typeof FileText }[] = [
  { id: "summary", label: "Resumo", icon: FileText },
  { id: "concepts", label: "Conceitos", icon: Lightbulb },
  { id: "formulas", label: "Fórmulas", icon: Sigma },
  { id: "examPoints", label: "Pontos para prova", icon: ListChecks },
  { id: "mindMap", label: "Mapa mental", icon: GitBranch },
  { id: "review", label: "Revisão", icon: ScrollText },
  { id: "flashcards", label: "Flashcards", icon: Layers },
];

function countNodes(node: MindMapNode): number {
  return 1 + node.children.reduce((total, child) => total + countNodes(child), 0);
}

type TopicNodeLike = { children: TopicNodeLike[] };

function countTopics(topics: TopicNodeLike[]): number {
  return topics.reduce((total, topic) => total + 1 + countTopics(topic.children), 0);
}

export function MaterialPanel({
  material,
  lessonTitle,
  stale,
  updating,
  onUpdate,
  onSeek,
}: {
  material: StudyMaterialView;
  lessonTitle: string;
  stale?: boolean;
  updating?: boolean;
  onUpdate?: () => void;
  onSeek: (seconds: number) => void;
}) {
  const [tab, setTab] = useState<TabId>("summary");
  const [focus, setFocus] = useState<{ type: "topic" | "concept" | "formula"; id: string; nonce: number } | null>(null);

  const counts = useMemo<Record<TabId, number | null>>(
    () => ({
      summary: material.summary ? countTopics(material.summary.topics) : 0,
      concepts: material.concepts?.length ?? 0,
      formulas: material.formulas?.length ?? 0,
      examPoints: material.examPoints?.length ?? 0,
      mindMap: material.mindMap ? countNodes(material.mindMap.root) : 0,
      review: material.review
        ? material.review.keyPoints.length +
          material.review.mustKnowConcepts.length +
          material.review.essentialFormulas.length +
          material.review.relations.length
        : 0,
      flashcards: material.flashcards?.length ?? 0,
    }),
    [material],
  );

  useEffect(() => {
    if (!focus) return;
    const id = `material-${focus.type}-${focus.id}`;
    const timer = window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [focus, tab]);

  const openReference = (ref: { type: "topic" | "concept" | "formula"; id: string }) => {
    setTab(ref.type === "topic" ? "summary" : ref.type === "concept" ? "concepts" : "formulas");
    setFocus({ ...ref, nonce: Date.now() });
  };

  const warnings = material.meta?.warnings ?? [];
  const coverage = material.meta?.coverage ?? [];
  const coveredSeconds = coverage.reduce((total, range) => total + Math.max(0, range.end - range.start), 0);

  return (
    <div className="space-y-4">
      {(stale || material.status === "failed" || material.status === "generating") && (
        <div className="flex flex-wrap items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-amber-100">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold">
              {stale
                ? "Este material está desatualizado em relação à transcrição atual."
                : material.status === "generating"
                  ? "O material está sendo atualizado. O conteúdo anterior continua disponível."
                  : "A última atualização do material falhou."}
            </p>
            {material.lastError && material.status === "failed" && (
              <p className="mt-1 text-[11px] leading-relaxed text-amber-100/80">{material.lastError}</p>
            )}
            {stale && (
              <p className="mt-1 text-[11px] leading-relaxed text-amber-100/80">
                A transcrição mudou (ou o processamento foi atualizado). Regenere para obter explicações e timestamps fiéis ao texto atual.
              </p>
            )}
          </div>
          {onUpdate && (
            <button
              type="button"
              onClick={onUpdate}
              disabled={updating}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-[11px] font-bold text-amber-100 transition hover:bg-amber-400/20 disabled:opacity-60"
            >
              {updating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {updating ? "Atualizando…" : "Atualizar material"}
            </button>
          )}
        </div>
      )}

      {warnings.length > 0 && (
        <div className="rounded-xl border border-surface-border bg-canvas/40 px-4 py-3">
          <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-ink-faint">
            <AlertCircle className="h-3 w-3" /> Observações sobre esta aula
          </p>
          <ul className="mt-1.5 space-y-1">
            {warnings.map((warning, index) => (
              <li key={`${index}-${warning.slice(0, 24)}`} className="text-[11px] leading-relaxed text-ink-muted">
                <MathText text={warning} />
              </li>
            ))}
          </ul>
          {coveredSeconds > 0 && material.meta && (
            <p className="mt-1.5 text-[10px] text-ink-faint">
              Cobertura transcrita: {formatTime(coveredSeconds)} em {coverage.length} trecho(s) de tempo.
            </p>
          )}
        </div>
      )}

      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {TABS.map((item) => {
          const Icon = item.icon;
          const count = counts[item.id];
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition",
                tab === item.id
                  ? "border-brand-500/50 bg-brand-500/15 text-brand-200"
                  : "border-surface-border text-ink-muted hover:border-brand-500/30 hover:text-ink",
              )}
              aria-current={tab === item.id ? "page" : undefined}
            >
              <Icon className="h-3.5 w-3.5" /> {item.label}
              {typeof count === "number" && count > 0 && (
                <span className={cn("rounded-full px-1.5 py-0.5 text-[9px] font-bold", tab === item.id ? "bg-brand-500/25 text-brand-100" : "bg-white/5 text-ink-faint")}>
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="min-h-[280px]">
        {tab === "summary" && material.summary && <SummaryView summary={material.summary} onSeek={onSeek} />}
        {tab === "concepts" && <ConceptsView concepts={material.concepts ?? []} onSeek={onSeek} />}
        {tab === "formulas" && <FormulasView formulas={material.formulas ?? []} onSeek={onSeek} />}
        {tab === "examPoints" && <ExamPointsView points={material.examPoints ?? []} onSeek={onSeek} />}
        {tab === "mindMap" &&
          (material.mindMap ? (
            <MindMapView mindMap={material.mindMap} onSeek={onSeek} onOpenReference={openReference} lessonTitle={lessonTitle} />
          ) : (
            <p className="text-xs text-ink-muted">O mapa mental não foi gerado para esta aula.</p>
          ))}
        {tab === "review" && material.review && <ReviewView review={material.review} onSeek={onSeek} />}
        {tab === "flashcards" && <FlashcardsView cards={material.flashcards ?? []} onSeek={onSeek} />}
      </div>
    </div>
  );
}
