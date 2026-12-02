"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, BookOpen, FileText, GitBranch, Lightbulb, Play, Sigma, Star, Target } from "lucide-react";
import { apiFetch, ApiRequestError, formatTime } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { Badge, EmptyState, Select } from "@/components/ui";
import { MathText } from "@/components/study-material/math-text";
import type { FavoriteKind, FavoriteView } from "@/lib/study-hub/types";
import { FAVORITE_KIND_LABEL } from "@/lib/study-hub/types";

function kindIcon(kind: FavoriteKind) {
  if (kind === "formula") return <Sigma className="h-4 w-4 text-amber-300" />;
  if (kind === "concept") return <Lightbulb className="h-4 w-4 text-aqua-300" />;
  if (kind === "mind_map") return <GitBranch className="h-4 w-4 text-brand-300" />;
  if (kind === "exam_point") return <Target className="h-4 w-4 text-red-300" />;
  if (kind === "review") return <FileText className="h-4 w-4 text-ink-muted" />;
  return <BookOpen className="h-4 w-4 text-brand-300" />;
}

function sectionFor(kind: FavoriteKind) {
  if (kind === "formula") return "formulas";
  if (kind === "concept") return "concepts";
  if (kind === "exam_point") return "examPoints";
  if (kind === "review") return "review";
  return "summary";
}

export function FavoritesView({ initialFavorites }: { initialFavorites: FavoriteView[] }) {
  const [favorites, setFavorites] = useState(initialFavorites);
  const [kind, setKind] = useState<"all" | FavoriteKind>("all");
  const [error, setError] = useState("");

  const filtered = useMemo(
    () => favorites.filter((item) => kind === "all" || item.kind === kind),
    [favorites, kind],
  );

  const kinds = useMemo(() => {
    const map = new Map<FavoriteKind, number>();
    for (const item of favorites) map.set(item.kind, (map.get(item.kind) ?? 0) + 1);
    return [...map.entries()];
  }, [favorites]);

  async function remove(item: FavoriteView) {
    const previous = favorites;
    setFavorites((current) => current.filter((entry) => entry.id !== item.id));
    try {
      await apiFetch("/api/study-hub/favorites", {
        method: "POST",
        body: JSON.stringify({
          moduleId: item.moduleId,
          kind: item.kind,
          itemId: item.itemId,
          label: item.label,
          context: item.context,
        }),
      });
    } catch (err) {
      setFavorites(previous);
      setError(err instanceof ApiRequestError ? err.message : "Não foi possível remover o favorito.");
    }
  }

  return (
    <div className="space-y-6">
      <Link href="/estudos" className="inline-flex items-center gap-2 text-sm text-ink-muted transition hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Central de Estudos
      </Link>

      <header className="rounded-3xl border border-surface-border bg-surface/60 p-6 sm:p-8">
        <p className="eyebrow mb-2">Sua biblioteca</p>
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Favoritos</h1>
        <p className="mt-3 text-sm text-ink-muted">Fórmulas, conceitos, tópicos e pontos de revisão que você marcou para consultar depois.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Badge tone="brand">{favorites.length} itens</Badge>
          {kinds.map(([key, count]) => (
            <Badge key={key} tone="neutral">{FAVORITE_KIND_LABEL[key]}: {count}</Badge>
          ))}
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)} className="w-auto min-w-[180px]" aria-label="Filtrar favoritos">
          <option value="all">Todos os tipos</option>
          {kinds.map(([key, count]) => (
            <option key={key} value={key}>{FAVORITE_KIND_LABEL[key]} ({count})</option>
          ))}
        </Select>
        <span className="text-xs text-ink-faint">{filtered.length} item(ns) exibido(s)</span>
      </div>

      {error && <p className="text-sm text-red-300">{error}</p>}

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Star className="h-8 w-8" />}
          title="Nenhum favorito ainda"
          description="Abra um módulo na Central de Estudos e use a estrela nos tópicos, fórmulas, conceitos e revisões para salvá-los aqui."
          action={<Link href="/estudos" className="btn-primary">Explorar módulos</Link>}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {filtered.map((item) => {
            const href = `/estudos/${item.moduleId}?section=${sectionFor(item.kind)}&item=${encodeURIComponent(`${item.kind}:${item.itemId}`)}`;
            return (
              <div key={item.id} className="card flex flex-col gap-3 p-4">
                <div className="flex items-start gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-surface-border bg-canvas/50">
                    {kindIcon(item.kind)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-ink-faint">{FAVORITE_KIND_LABEL[item.kind]}</p>
                    <p className="line-clamp-2 text-sm font-semibold leading-snug"><MathText text={item.label} /></p>
                    <p className="mt-0.5 truncate text-[11px] text-ink-muted">{item.subjectName} · {item.moduleName}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void remove(item)}
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-amber-400/40 bg-amber-400/15 text-amber-200 transition hover:bg-amber-400/25"
                    title="Remover dos favoritos"
                    aria-label="Remover dos favoritos"
                  >
                    <Star className="h-3.5 w-3.5 fill-current" />
                  </button>
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-2">
                  <Link href={href} className="inline-flex items-center gap-1 rounded-lg border border-brand-500/25 bg-brand-500/10 px-2.5 py-1 text-[11px] font-semibold text-brand-200 transition hover:bg-brand-500/20">
                    Abrir no módulo
                  </Link>
                  {item.context?.lessonId && item.context.startSec !== undefined && (
                    <Link
                      href={`/assistir/${item.context.lessonId}?t=${Math.floor(item.context.startSec)}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-surface-border px-2.5 py-1 text-[11px] font-semibold text-ink-muted transition hover:border-brand-500/35 hover:text-ink"
                    >
                      <Play className="h-2.5 w-2.5 fill-current" /> Aula em {formatTime(item.context.startSec)}
                    </Link>
                  )}
                  {item.context?.lessonTitle && <span className="truncate text-[10px] text-ink-faint">{item.context.lessonTitle}</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
