"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  Clock3,
  FileText,
  FolderOpen,
  GraduationCap,
  Layers,
  Lightbulb,
  Loader2,
  Play,
  Search,
  Sigma,
  Sparkles,
  Star,
  Target,
  TriangleAlert,
} from "lucide-react";
import { ApiRequestError, apiFetch, formatTime } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { Badge, Card, EmptyState, Input, ProgressBar, Select } from "@/components/ui";
import { MathText } from "@/components/study-material/math-text";
import { AiQuestionGenerator } from "./ai-question-generator";
import { ModuleReviewBuilder } from "./module-review-builder";
import type { ModuleCard, ModuleCardListResponse, StudyHubSearchHit, StudyHubSearchResponse } from "@/lib/study-hub/types";

const EMPTY_SEARCH: StudyHubSearchResponse = { query: "", hits: [], total: 0, truncated: false };

function formatWhen(value: string | null) {
  if (!value) return "Sem acesso";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Sem acesso";
  const diff = Date.now() - date.getTime();
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "Agora";
  if (minutes < 60) return `${minutes} min atrás`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h atrás`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} d atrás`;
  return date.toLocaleDateString("pt-BR");
}

function consolidationBadge(card: ModuleCard) {
  if (card.consolidation.status === "generating") return { tone: "aqua" as const, label: "Gerando" };
  if (card.consolidation.status === "failed") return { tone: "red" as const, label: "Falha" };
  if (card.consolidation.stale) return { tone: "amber" as const, label: "Desatualizado" };
  if (card.consolidation.status === "completed") {
    return card.consolidation.partial
      ? { tone: "amber" as const, label: "Consolidação parcial" }
      : { tone: "green" as const, label: "Consolidado" };
  }
  if (card.hasMaterials) return { tone: "brand" as const, label: "Pronto para consolidar" };
  return { tone: "neutral" as const, label: "Sem materiais" };
}

function searchIcon(type: StudyHubSearchHit["type"]) {
  if (type === "formula") return <Sigma className="h-4 w-4 text-amber-300" />;
  if (type === "concept") return <Lightbulb className="h-4 w-4 text-aqua-300" />;
  if (type === "exam_point") return <Target className="h-4 w-4 text-red-300" />;
  if (type === "flashcard") return <Layers className="h-4 w-4 text-brand-300" />;
  if (type === "lesson") return <Play className="h-4 w-4 text-brand-300" />;
  if (type === "module") return <FolderOpen className="h-4 w-4 text-brand-300" />;
  return <FileText className="h-4 w-4 text-ink-muted" />;
}

function searchTypeLabel(type: StudyHubSearchHit["type"]) {
  const labels: Record<StudyHubSearchHit["type"], string> = {
    module: "Módulo",
    topic: "Resumo",
    concept: "Conceito",
    formula: "Fórmula",
    exam_point: "Ponto para prova",
    review: "Revisão",
    flashcard: "Flashcard",
    lesson: "Aula",
  };
  return labels[type];
}

export function StudyHub({
  initialData,
  aiEnabled = true,
}: {
  initialData: ModuleCardListResponse;
  aiEnabled?: boolean;
}) {
  const [data, setData] = useState(initialData);
  const [query, setQuery] = useState("");
  const [subject, setSubject] = useState("");
  const [sort, setSort] = useState<"recent" | "name" | "progress" | "materials">("recent");
  const [onlyMaterials, setOnlyMaterials] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [smart, setSmart] = useState<StudyHubSearchResponse>(EMPTY_SEARCH);
  const [searching, setSearching] = useState(false);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set("q", query.trim());
        if (subject) params.set("subject", subject);
        if (sort) params.set("sort", sort);
        if (onlyMaterials) params.set("materials", "1");
        const fresh = await apiFetch<ModuleCardListResponse>(`/api/study-hub/modules?${params.toString()}`);
        setData((current) => ({ ...fresh, recent: current.recent }));
      } catch (err) {
        setError(err instanceof ApiRequestError ? err.message : "Não foi possível carregar os módulos.");
      } finally {
        setLoading(false);
      }
    }, query.trim() ? 260 : 0);
    return () => window.clearTimeout(timer);
  }, [query, subject, sort, onlyMaterials]);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) {
      setSmart(EMPTY_SEARCH);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const result = await apiFetch<StudyHubSearchResponse>(`/api/study-hub/search?q=${encodeURIComponent(text)}`);
        if (!cancelled) setSmart(result);
      } catch {
        if (!cancelled) setSmart(EMPTY_SEARCH);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const hasSmartResults = smart.hits.length > 0;
  const showDiscovery = query.trim().length < 2;
  const recent = data.recent.length ? data.recent : initialData.recent;

  return (
    <div className="space-y-8">
      <header className="relative overflow-hidden rounded-3xl border border-surface-border bg-surface/60 p-6 sm:p-8">
        <div className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-brand-500/10 blur-3xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-2xl">
            <p className="eyebrow mb-2">Biblioteca inteligente</p>
            <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Central de Estudos</h1>
            <p className="mt-3 text-sm leading-relaxed text-ink-muted">
              Todos os materiais produzidos pelo Assistente de Estudos, organizados por módulo: apostila geral, mapas mentais,
              fórmulas, conceitos, revisão e flashcards, com acesso direto aos trechos das videoaulas.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Badge tone="brand">{data.totals.modules} módulos</Badge>
              <Badge tone="green">{data.totals.withMaterials} com materiais</Badge>
              <Badge tone="neutral">{data.totals.processedLessons} aulas processadas</Badge>
              <Link href="/estudos/favoritos" className="inline-flex items-center gap-1 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/20">
                <Star className="h-3 w-3" /> Favoritos
              </Link>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center sm:min-w-[300px]">
            <Stat label="Módulos" value={data.totals.modules} icon={<FolderOpen className="h-4 w-4" />} />
            <Stat label="Com material" value={data.totals.withMaterials} icon={<GraduationCap className="h-4 w-4" />} />
            <Stat label="Aulas processadas" value={data.totals.processedLessons} icon={<Sparkles className="h-4 w-4" />} />
          </div>
        </div>
      </header>

      <ModuleReviewBuilder
        modules={initialData.modules}
        subjects={initialData.subjects}
        enabled={aiEnabled}
      />

      <AiQuestionGenerator />

      {recent.length > 0 && (
        <section>
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <p className="eyebrow">Continuar estudando</p>
              <h2 className="section-title mt-1">Retome de onde parou</h2>
            </div>
          </div>
          <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
            {recent.slice(0, 6).map((card) => (
              <Link key={card.id} href={`/estudos/${card.id}`} className="card card-hover flex w-72 shrink-0 flex-col gap-2 p-4">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: card.accent }} />
                  <span className="truncate text-[11px] text-ink-faint">{card.subject.name}</span>
                  <span className="ml-auto shrink-0 text-[10px] text-ink-faint">{formatWhen(card.lastAccessedAt)}</span>
                </div>
                <p className="line-clamp-2 text-sm font-semibold">{card.name}</p>
                <div className="mt-auto flex items-center justify-between text-[10px] text-ink-faint">
                  <span>{card.processedLessons}/{card.totalLessons} aulas</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-brand-300">Abrir <ArrowRight className="h-3 w-3" /></span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Pesquisar módulos, assuntos, fórmulas e conceitos…"
              className="py-3 pl-10"
              aria-label="Pesquisar na Central de Estudos"
            />
            {searching && <Loader2 className="absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-brand-300" />}
          </div>
          <Select value={subject} onChange={(event) => setSubject(event.target.value)} className="w-auto min-w-[150px]" aria-label="Filtrar por disciplina">
            <option value="">Todas as disciplinas</option>
            {data.subjects.map((item) => (
              <option key={item.id} value={item.id}>{item.name} ({item.moduleCount})</option>
            ))}
          </Select>
          <Select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} className="w-auto min-w-[160px]" aria-label="Ordenar módulos">
            <option value="recent">Acesso recente</option>
            <option value="materials">Mais materiais</option>
            <option value="progress">Meu progresso</option>
            <option value="name">Nome</option>
          </Select>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-surface-border bg-surface/60 px-3 py-2.5 text-xs text-ink-muted">
            <input type="checkbox" checked={onlyMaterials} onChange={(event) => setOnlyMaterials(event.target.checked)} className="h-3.5 w-3.5 accent-[#8b70ff]" />
            Só com materiais
          </label>
        </div>

        {error && <p className="text-sm text-red-300">{error}</p>}

        {hasSmartResults && (
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-surface-border px-4 py-3">
              <div>
                <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-brand-300">
                  <Sparkles className="h-3.5 w-3.5" /> Materiais encontrados
                </p>
                <p className="mt-0.5 text-[11px] text-ink-faint">{smart.total} resultado(s) dentro dos materiais consolidados e das aulas.</p>
              </div>
              {smart.truncated && <Badge tone="neutral">Primeiros {smart.hits.length}</Badge>}
            </div>
            <div className="divide-y divide-surface-border">
              {smart.hits.slice(0, 14).map((hit) => {
                const href = `/estudos/${hit.moduleId}?section=${hit.section}&item=${encodeURIComponent(`${hit.type}:${hit.id}`)}`;
                return (
                  <div key={`${hit.type}-${hit.id}-${hit.lessonId ?? ""}`} className="flex flex-wrap items-start gap-3 px-4 py-3 transition hover:bg-white/[0.03]">
                    <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-surface-border bg-canvas/50">
                      {searchIcon(hit.type)}
                    </span>
                    <Link href={href} className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                        <span className="truncate"><MathText text={hit.title} /></span>
                        <span className="rounded-full border border-surface-border bg-white/5 px-1.5 py-0.5 text-[9px] font-semibold text-ink-faint">{searchTypeLabel(hit.type)}</span>
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-ink-muted">
                        <MathText text={hit.snippet} />
                      </p>
                      <p className="mt-1 text-[10px] text-ink-faint">
                        {hit.subjectName} · {hit.moduleName}
                        {hit.lessonTitle ? ` · ${hit.lessonTitle}` : ""}
                      </p>
                    </Link>
                    {hit.lessonId && hit.startSec !== null && hit.startSec !== undefined && (
                      <Link
                        href={`/assistir/${hit.lessonId}?t=${Math.floor(hit.startSec)}`}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-brand-500/25 bg-brand-500/10 px-2 py-0.5 text-[10px] font-semibold text-brand-200 transition hover:bg-brand-500/20"
                      >
                        <Play className="h-2.5 w-2.5 fill-current" /> {formatTime(hit.startSec)}
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        )}

        {loading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => <div key={index} className="skeleton h-44" />)}
          </div>
        ) : data.modules.length === 0 ? (
          <EmptyState
            icon={<Search className="h-8 w-8" />}
            title={query.trim() ? "Nenhum módulo encontrado" : "Nenhum módulo disponível"}
            description={query.trim() ? `Não encontramos módulos para “${query.trim()}”. Tente outro termo ou remova os filtros.` : "Os módulos aparecem aqui conforme forem cadastrados na plataforma."}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {data.modules.map((card) => {
              const badge = consolidationBadge(card);
              return (
                <Link key={card.id} href={`/estudos/${card.id}`} className="card card-hover group flex flex-col gap-3 p-5">
                  <div className="flex items-start gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10" style={{ background: `${card.accent}22`, color: card.accent }}>
                      <GraduationCap className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] text-ink-faint">{card.subject.name}</p>
                      <h3 className="line-clamp-2 font-display text-sm font-bold leading-snug">{card.name}</h3>
                    </div>
                    <Badge tone={badge.tone} className="shrink-0">{badge.label}</Badge>
                  </div>

                  {card.description && <p className="line-clamp-2 text-[11px] leading-relaxed text-ink-muted">{card.description}</p>}

                  <div className="mt-auto space-y-2">
                    <div className="flex items-center justify-between text-[10px] text-ink-faint">
                      <span>{card.processedLessons} de {card.totalLessons} aulas com material</span>
                      <span className="font-bold text-brand-200">{card.materialPercent}%</span>
                    </div>
                    <ProgressBar value={card.materialPercent} tone={card.materialPercent === 100 ? "green" : "brand"} />
                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-ink-faint">
                      {card.pendingLessons > 0 && <span className="inline-flex items-center gap-1"><TriangleAlert className="h-3 w-3 text-amber-300/80" /> {card.pendingLessons} sem material</span>}
                      {card.favoriteCount > 0 && <span className="inline-flex items-center gap-1"><Star className="h-3 w-3 text-amber-300/80" /> {card.favoriteCount}</span>}
                      <span className="inline-flex items-center gap-1"><Clock3 className="h-3 w-3" /> {formatWhen(card.lastAccessedAt ?? card.lastUpdatedAt)}</span>
                      <span className="ml-auto inline-flex items-center gap-1 font-semibold text-brand-300 transition group-hover:gap-2">
                        Abrir <ArrowRight className="h-3 w-3" />
                      </span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}

        {showDiscovery && data.modules.length > 0 && (
          <p className="text-center text-[11px] text-ink-faint">
            Dica: pesquise “resistência shunt” ou o nome de um assunto para encontrar fórmulas, conceitos e trechos das aulas.
          </p>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, icon }: { label: string; value: number; icon: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-white/8 bg-black/20 px-3 py-3">
      <p className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-wider text-ink-faint">{icon}</p>
      <p className="mt-1 font-display text-xl font-extrabold text-ink">{value}</p>
      <p className="text-[10px] text-ink-faint">{label}</p>
    </div>
  );
}
