"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Download,
  FileText,
  GitBranch,
  GraduationCap,
  Layers,
  Lightbulb,
  ListChecks,
  Loader2,
  Play,
  RefreshCw,
  ScrollText,
  Sigma,
  Sparkles,
  Star,
  Target,
  TriangleAlert,
} from "lucide-react";
import { ApiRequestError, apiFetch, formatTime } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { Badge, Button, Card, ProgressBar } from "@/components/ui";
import { MaterialPanel } from "@/components/study-material/material-panel";
import { MathText } from "@/components/study-material/math-text";
import type { StudyMaterialView } from "@/components/study-material/material-types";
import { MindMapView } from "@/components/study-material/mind-map-view";
import {
  ConceptsView,
  ExamPointsView,
  FormulasView,
  ReviewView,
  SummaryView,
  type FavoritePayload,
} from "@/components/study-material/material-views";
import type { MindMapNode } from "@/lib/ai/material-schema";
import type {
  ModuleDetailResponse,
  ModuleLessonRow,
  ModuleSectionId,
  ModuleMaterialSections,
} from "@/lib/study-hub/types";
import { MODULE_SECTION_LABEL } from "@/lib/study-hub/types";
import { ModuleFlashcards } from "./module-flashcards";

const TABS: { id: ModuleSectionId; label: string; icon: typeof BookOpen }[] = [
  { id: "summary", label: "Resumo geral", icon: BookOpen },
  { id: "mindMap", label: "Mapas mentais", icon: GitBranch },
  { id: "formulas", label: "Fórmulas", icon: Sigma },
  { id: "concepts", label: "Conceitos", icon: Lightbulb },
  { id: "examPoints", label: "Pontos para prova", icon: ListChecks },
  { id: "review", label: "Revisão geral", icon: ScrollText },
  { id: "flashcards", label: "Flashcards", icon: Layers },
  { id: "lessons", label: "Por aula", icon: GraduationCap },
];

type LessonMaterialResponse = {
  lesson: { id: string; title: string; description: string; position: number; durationSec: number | null; updatedAt: string };
  material: StudyMaterialView | null;
  stale: boolean;
};

function countNodes(node: MindMapNode): number {
  return 1 + node.children.reduce((total, child) => total + countNodes(child), 0);
}

function countTopics(topics: ModuleMaterialSections["summary"]["topics"]): number {
  return topics.reduce((total, topic) => total + 1 + countTopics(topic.children), 0);
}

function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("pt-BR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function statusTone(status: ModuleDetailResponse["consolidation"]["status"]): "brand" | "aqua" | "green" | "amber" | "red" | "neutral" {
  if (status === "completed") return "green";
  if (status === "generating") return "aqua";
  if (status === "failed") return "red";
  if (status === "pending") return "amber";
  return "neutral";
}

function statusLabel(data: ModuleDetailResponse): string {
  if (data.consolidation.status === "generating") return "Gerando consolidação";
  if (data.consolidation.status === "failed") return "Falha na consolidação";
  if (data.consolidation.stale) return "Consolidação desatualizada";
  if (data.consolidation.material) return data.consolidation.partial ? "Consolidação parcial" : "Consolidação completa";
  if (data.stats.processedLessons > 0) return "Pronta para consolidar";
  return "Sem materiais";
}

export function ModuleHub({
  initialData,
  initialSection,
  focusItem,
}: {
  initialData: ModuleDetailResponse;
  initialSection?: ModuleSectionId;
  focusItem?: string | null;
}) {
  const router = useRouter();
  const moduleId = initialData.module.id;
  const [data, setData] = useState(initialData);
  const [tab, setTab] = useState<ModuleSectionId>(initialSection ?? initialData.stats.lastAccessSection);
  const [generating, setGenerating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [favorites, setFavorites] = useState<Set<string>>(
    () => new Set(initialData.favorites.map((item) => `${item.kind}:${item.itemId}`)),
  );
  const [seenKeys, setSeenKeys] = useState<string[]>(initialData.flashcardProgress.seenKeys);
  const [lessonCache, setLessonCache] = useState<
    Record<string, { loading: boolean; error?: string; data?: LessonMaterialResponse }>
  >({});
  const pendingSeen = useRef<Set<string>>(new Set());
  const seenTimer = useRef<number | null>(null);

  const consolidation = data.consolidation;
  const material = consolidation.material;

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const fresh = await apiFetch<ModuleDetailResponse>(`/api/study-hub/modules/${moduleId}`);
      setData(fresh);
      setFavorites(new Set(fresh.favorites.map((item) => `${item.kind}:${item.itemId}`)));
      setSeenKeys(fresh.flashcardProgress.seenKeys);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Não foi possível atualizar o módulo.");
    } finally {
      setRefreshing(false);
    }
  }, [moduleId]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void apiFetch(`/api/study-hub/modules/${moduleId}/visit`, {
        method: "POST",
        body: JSON.stringify({ section: tab }),
      }).catch(() => {});
    }, 700);
    return () => window.clearTimeout(handle);
  }, [moduleId, tab]);

  useEffect(() => {
    if (!focusItem) return;
    const [type] = focusItem.split(":");
    const handle = window.setTimeout(() => {
      document.getElementById(`material-${type}-${focusItem.split(":").slice(1).join(":")}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 350);
    return () => window.clearTimeout(handle);
  }, [focusItem]);

  const counts = useMemo(() => {
    const summaryCount = material?.summary ? countTopics(material.summary.topics) : 0;
    const mindMapCount = material?.mindMap ? countNodes(material.mindMap.root) : 0;
    const reviewCount = material?.review
      ? material.review.keyPoints.length +
        material.review.mustKnowConcepts.length +
        material.review.essentialFormulas.length +
        material.review.relations.length
      : 0;
    return {
      summary: summaryCount,
      mindMap: mindMapCount,
      formulas: material?.formulas.length ?? 0,
      concepts: material?.concepts.length ?? 0,
      examPoints: material?.examPoints.length ?? 0,
      review: reviewCount,
      flashcards: data.flashcards.length,
      lessons: data.lessons.length,
    } satisfies Record<ModuleSectionId, number>;
  }, [material, data.flashcards.length, data.lessons.length]);

  const isFavorite = useCallback((kind: string, id: string) => favorites.has(`${kind}:${id}`), [favorites]);

  const toggleFavorite = useCallback(
    async (item: FavoritePayload) => {
      const key = `${item.kind}:${item.id}`;
      const wasFavorite = favorites.has(key);
      setFavorites((current) => {
        const next = new Set(current);
        if (wasFavorite) next.delete(key);
        else next.add(key);
        return next;
      });
      try {
        const result = await apiFetch<{ favorite: boolean }>("/api/study-hub/favorites", {
          method: "POST",
          body: JSON.stringify({
            moduleId,
            kind: item.kind,
            itemId: item.id,
            label: item.label,
            context: {
              lessonId: item.lessonId,
              startSec: item.startSec,
              moduleSection: moduleSectionForFavorite(item.kind),
            },
          }),
        });
        setFavorites((current) => {
          const next = new Set(current);
          if (result.favorite) next.add(key);
          else next.delete(key);
          return next;
        });
        setNotice(result.favorite ? "Adicionado aos favoritos." : "Removido dos favoritos.");
      } catch (err) {
        setFavorites((current) => {
          const next = new Set(current);
          if (wasFavorite) next.add(key);
          else next.delete(key);
          return next;
        });
        setError(err instanceof ApiRequestError ? err.message : "Não foi possível atualizar o favorito.");
      }
    },
    [favorites, moduleId],
  );

  const markSeen = useCallback(
    (key: string) => {
      setSeenKeys((current) => (current.includes(key) ? current : [...current, key]));
      pendingSeen.current.add(key);
      if (seenTimer.current) window.clearTimeout(seenTimer.current);
      seenTimer.current = window.setTimeout(() => {
        const keys = [...pendingSeen.current];
        pendingSeen.current.clear();
        void apiFetch("/api/study-hub/flashcards", {
          method: "POST",
          body: JSON.stringify({ moduleId, keys, lastKey: key }),
        }).catch(() => {});
      }, 900);
    },
    [moduleId],
  );

  useEffect(
    () => () => {
      if (seenTimer.current) window.clearTimeout(seenTimer.current);
    },
    [],
  );

  const generate = useCallback(async () => {
    if (generating) return;
    setGenerating(true);
    setError("");
    setNotice("");
    try {
      await apiFetch(`/api/study-hub/modules/${moduleId}`, {
        method: "POST",
        body: JSON.stringify({ force: Boolean(material) }),
      });
      await refresh();
      setTab("summary");
      setNotice("Consolidação do módulo atualizada.");
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Não foi possível consolidar o módulo.");
      await refresh();
    } finally {
      setGenerating(false);
    }
  }, [generating, material, moduleId, refresh]);

  const openLessonAt = useCallback(
    (lessonId: string, seconds: number) => {
      const target = Math.max(0, Math.floor(seconds));
      router.push(`/assistir/${lessonId}?t=${target}`);
    },
    [router],
  );

  const openReference = useCallback((ref: { type: "topic" | "concept" | "formula"; id: string }) => {
    const next = ref.type === "topic" ? "summary" : ref.type === "concept" ? "concepts" : "formulas";
    setTab(next);
    window.setTimeout(() => {
      document.getElementById(`material-${ref.type}-${ref.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 90);
  }, []);

  const loadLessonMaterial = useCallback(
    async (lessonId: string) => {
      if (lessonCache[lessonId]?.data || lessonCache[lessonId]?.loading) return;
      setLessonCache((current) => ({ ...current, [lessonId]: { loading: true } }));
      try {
        const result = await apiFetch<LessonMaterialResponse>(`/api/study-hub/modules/${moduleId}/lessons/${lessonId}`);
        setLessonCache((current) => ({ ...current, [lessonId]: { loading: false, data: result } }));
      } catch (err) {
        setLessonCache((current) => ({
          ...current,
          [lessonId]: { loading: false, error: err instanceof ApiRequestError ? err.message : "Falha ao carregar o material." },
        }));
      }
    },
    [lessonCache, moduleId],
  );

  const exportable = tab === "summary" || tab === "review" || tab === "formulas";

  return (
    <div className="space-y-6">
      <Link href="/estudos" className="inline-flex items-center gap-2 text-sm text-ink-muted transition hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Central de Estudos
      </Link>

      <header className="relative overflow-hidden rounded-3xl border border-surface-border bg-surface/60 p-6 sm:p-8">
        <div className="absolute -right-16 -top-20 h-64 w-64 rounded-full opacity-10 blur-3xl" style={{ background: data.module.accent }} />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div className="min-w-0">
            <p className="eyebrow mb-2">{data.module.subject.name} · Central de Estudos</p>
            <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">{data.module.name}</h1>
            {data.module.description && <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-muted">{data.module.description}</p>}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Badge tone={statusTone(consolidation.status)}>
                {consolidation.status === "generating" && <Loader2 className="h-3 w-3 animate-spin" />}
                {statusLabel(data)}
              </Badge>
              <Badge tone="neutral">{data.stats.processedLessons} de {data.stats.totalLessons} aulas com materiais</Badge>
              {consolidation.generatedAt && <Badge tone="neutral">Atualizado em {formatDate(consolidation.generatedAt)}</Badge>}
              {consolidation.partial && <Badge tone="amber"><TriangleAlert className="h-3 w-3" /> Cobertura parcial</Badge>}
            </div>
          </div>
          <div className="flex w-full max-w-sm flex-col gap-2">
            <div className="rounded-2xl border border-white/8 bg-black/20 p-4">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="text-ink-muted">Materiais das aulas</span>
                <span className="font-bold text-brand-200">{data.stats.materialPercent}%</span>
              </div>
              <ProgressBar value={data.stats.materialPercent} tone={data.stats.materialPercent === 100 ? "green" : "brand"} />
              <p className="mt-2 text-[11px] text-ink-faint">
                {data.stats.processedLessons} processadas · {data.stats.pendingLessons} pendentes · {data.stats.completedLessons} aulas concluídas por você
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void generate()} loading={generating} disabled={!consolidation.canGenerate || consolidation.status === "generating"}>
                {material ? <RefreshCw className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
                {material ? (consolidation.stale ? "Atualizar consolidação" : "Regerar consolidação") : "Gerar resumo geral"}
              </Button>
              {exportable && material && (
                <a
                  href={`/estudos/${moduleId}/imprimir?section=${tab}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-ghost inline-flex items-center gap-2 text-sm"
                >
                  <Download className="h-4 w-4" /> Exportar PDF
                </a>
              )}
              <Link href="/estudos/favoritos" className="btn-ghost inline-flex items-center gap-2 text-sm">
                <Star className="h-4 w-4" /> Favoritos
              </Link>
            </div>
          </div>
        </div>
      </header>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={() => setError("")} className="text-red-200/70 hover:text-red-100" aria-label="Fechar erro">✕</button>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 rounded-xl border border-brand-500/30 bg-brand-500/10 px-4 py-3 text-sm text-brand-100">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> <span className="min-w-0 flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice("")} className="text-brand-200/70 hover:text-brand-100" aria-label="Fechar aviso">✕</button>
        </div>
      )}
      {!consolidation.canGenerate && consolidation.blockedReason && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-sm text-amber-100">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> <span className="min-w-0 flex-1">{consolidation.blockedReason}</span>
        </div>
      )}
      {consolidation.partial && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-amber-100">
          <p className="flex items-center gap-2 text-xs font-semibold">
            <TriangleAlert className="h-4 w-4" /> {material ? "Consolidação parcial" : "Cobertura parcial"}
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-amber-100/85">
            {consolidation.totalLessons - consolidation.completedLessons > 0
              ? `${consolidation.totalLessons - consolidation.completedLessons} aula(s) deste módulo ainda não possuem material completo. O conteúdo abaixo considera apenas as aulas processadas.`
              : "Algumas aulas deste módulo ainda não possuem material completo."}
          </p>
          {consolidation.warnings.length > 0 && (
            <ul className="mt-2 space-y-1">
              {consolidation.warnings.slice(0, 6).map((warning, index) => (
                <li key={`${index}-${warning.slice(0, 20)}`} className="text-[11px] leading-relaxed text-amber-100/80">
                  • <MathText text={warning} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {consolidation.status === "failed" && consolidation.lastError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          <p className="flex items-center gap-2 text-xs font-semibold"><AlertCircle className="h-4 w-4" /> A última consolidação falhou</p>
          <p className="mt-1 text-[11px] text-red-200/80">{consolidation.lastError}</p>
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
                "inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-[11px] font-semibold transition",
                tab === item.id
                  ? "border-brand-500/50 bg-brand-500/15 text-brand-200"
                  : "border-surface-border text-ink-muted hover:border-brand-500/30 hover:text-ink",
              )}
              aria-current={tab === item.id ? "page" : undefined}
            >
              <Icon className="h-3.5 w-3.5" /> {item.label}
              {count > 0 && (
                <span className={cn("rounded-full px-1.5 py-0.5 text-[9px] font-bold", tab === item.id ? "bg-brand-500/25 text-brand-100" : "bg-white/5 text-ink-faint")}>
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="min-h-[320px]">
        {tab !== "lessons" && tab !== "flashcards" && !material && (
          <ConsolidationEmpty
            moduleName={data.module.name}
            processed={data.stats.processedLessons}
            total={data.stats.totalLessons}
            canGenerate={consolidation.canGenerate}
            reason={consolidation.blockedReason}
            generating={generating}
            onGenerate={() => void generate()}
          />
        )}

        {tab === "summary" && material && (
          <SummaryView
            summary={material.summary}
            onSeek={(seconds) => {
              const source = material.summary.topics.find((topic) => topic.time?.startSec === seconds)?.source;
              if (source) openLessonAt(source.lessonId, seconds);
            }}
            onSeekLesson={openLessonAt}
            isFavorite={isFavorite}
            onToggleFavorite={(item) => void toggleFavorite(item)}
          />
        )}
        {tab === "mindMap" && material && (
          <MindMapView
            mindMap={material.mindMap}
            lessonTitle={data.module.name}
            onSeek={(seconds) => {
              const root = material.mindMap.root;
              if (root.time?.startSec === seconds && root.source) openLessonAt(root.source.lessonId, seconds);
            }}
            onSeekNode={openLessonAt}
            onOpenReference={openReference}
            isFavorite={isFavorite}
            onToggleFavorite={(item) => void toggleFavorite(item)}
          />
        )}
        {tab === "formulas" && material && (
          <FormulasView formulas={material.formulas} onSeek={() => {}} onSeekLesson={openLessonAt} isFavorite={isFavorite} onToggleFavorite={(item) => void toggleFavorite(item)} />
        )}
        {tab === "concepts" && material && (
          <ConceptsView concepts={material.concepts} onSeek={() => {}} onSeekLesson={openLessonAt} isFavorite={isFavorite} onToggleFavorite={(item) => void toggleFavorite(item)} />
        )}
        {tab === "examPoints" && material && (
          <ExamPointsView points={material.examPoints} onSeek={() => {}} onSeekLesson={openLessonAt} isFavorite={isFavorite} onToggleFavorite={(item) => void toggleFavorite(item)} />
        )}
        {tab === "review" && material && (
          <ReviewView review={material.review} onSeek={() => {}} onSeekLesson={openLessonAt} isFavorite={isFavorite} onToggleFavorite={(item) => void toggleFavorite(item)} />
        )}

        {tab === "flashcards" && (
          <ModuleFlashcards cards={data.flashcards} seenKeys={seenKeys} onSeen={markSeen} onSeek={openLessonAt} />
        )}

        {tab === "lessons" && (
          <div className="space-y-3">
            <div className="rounded-2xl border border-surface-border bg-surface/50 p-4">
              <p className="text-xs font-semibold text-ink">Conteúdo organizado por aula</p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
                Cada aula mantém seu material individual. Abra para revisar ou clique para assistir no ponto indicado.
              </p>
            </div>
            {data.lessons.map((lesson) => (
              <LessonAccordion
                key={lesson.id}
                lesson={lesson}
                cache={lessonCache[lesson.id]}
                onOpen={() => loadLessonMaterial(lesson.id)}
                onSeek={openLessonAt}
                onNavigate={openLessonAt}
              />
            ))}
          </div>
        )}
      </div>

      {refreshing && (
        <p className="flex items-center gap-2 text-[11px] text-ink-faint">
          <Loader2 className="h-3 w-3 animate-spin" /> Atualizando dados do módulo…
        </p>
      )}
    </div>
  );
}

function moduleSectionForFavorite(kind: string): ModuleSectionId {
  if (kind === "formula") return "formulas";
  if (kind === "concept") return "concepts";
  if (kind === "exam_point") return "examPoints";
  if (kind === "review") return "review";
  return "summary";
}

function ConsolidationEmpty({
  moduleName,
  processed,
  total,
  canGenerate,
  reason,
  generating,
  onGenerate,
}: {
  moduleName: string;
  processed: number;
  total: number;
  canGenerate: boolean;
  reason: string | null;
  generating: boolean;
  onGenerate: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-brand-500/25 bg-surface/40 px-6 py-14 text-center">
      <span className="mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-brand-500/25 bg-brand-500/10 text-brand-300">
        <Sparkles className="h-7 w-7" />
      </span>
      <h3 className="font-display text-lg font-semibold">Resumo geral de {moduleName}</h3>
      <p className="mt-2 max-w-lg text-sm leading-relaxed text-ink-muted">
        A IA consolida os materiais das aulas já processadas em uma apostila única, com assuntos organizados, fórmulas, conceitos,
        pontos de revisão e links para os momentos da videoaula.
      </p>
      {processed > 0 ? (
        <p className="mt-2 text-xs text-ink-faint">
          {processed} de {total} aulas possuem material. A consolidação considerará essas aulas e ficará marcada como parcial.
        </p>
      ) : (
        <p className="mt-2 max-w-md text-xs text-amber-200/90">
          Este módulo ainda não tem aulas processadas. Abra uma videoaula e use o Assistente de Estudos para gerar o primeiro material.
        </p>
      )}
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        <Button onClick={onGenerate} loading={generating} disabled={!canGenerate}>
          <Sparkles className="h-4 w-4" /> Gerar resumo geral
        </Button>
        {!canGenerate && reason && <p className="max-w-sm text-[11px] text-ink-faint">{reason}</p>}
      </div>
    </div>
  );
}

function LessonAccordion({
  lesson,
  cache,
  onOpen,
  onSeek,
  onNavigate,
}: {
  lesson: ModuleLessonRow;
  cache?: { loading: boolean; error?: string; data?: LessonMaterialResponse };
  onOpen: () => void;
  onSeek: (lessonId: string, seconds: number) => void;
  onNavigate: (lessonId: string, seconds: number) => void;
}) {
  const hasMaterial = lesson.material.status === "completed";
  return (
    <div className={cn("rounded-2xl border border-surface-border bg-surface/50", lesson.isExample && "ml-4 sm:ml-8")}>
      <div className="flex flex-wrap items-center gap-3 p-4">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-surface-border bg-canvas/60 text-[10px] font-bold text-ink-muted">
          {lesson.isExample ? <CornerIcon /> : String(lesson.position + 1).padStart(2, "0")}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 truncate text-sm font-semibold">{lesson.title}</h3>
            {lesson.isExample && <Badge tone="neutral">Exemplo</Badge>}
            {hasMaterial ? (
              <Badge tone={lesson.material.legacy ? "amber" : lesson.material.stale ? "amber" : "green"}>
                {lesson.material.legacy ? "Material v1" : lesson.material.stale ? "Desatualizado" : "Material completo"}
              </Badge>
            ) : (
              <Badge tone="neutral">{lesson.material.status === "generating" ? "Gerando" : "Sem material"}</Badge>
            )}
            {lesson.progress?.completed && <Badge tone="green"><CheckCircle2 className="h-3 w-3" /> Concluída</Badge>}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-ink-faint">
            <span className="inline-flex items-center gap-1"><Clock3 className="h-3 w-3" /> {formatTime(lesson.durationSec)}</span>
            {hasMaterial && <span>{lesson.material.conceptCount} conceitos · {lesson.material.formulaCount} fórmulas · {lesson.material.cardCount} cartões</span>}
            {lesson.progress && lesson.progress.percent > 0 && <span className="text-brand-300">{Math.round(lesson.progress.percent)}% assistido</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {lesson.hasVideo && (
            <Link href={`/assistir/${lesson.id}`} className="btn-ghost inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px]">
              <Play className="h-3 w-3 fill-current" /> Assistir
            </Link>
          )}
          {hasMaterial && (
            <details className="group" onToggle={(event) => { if ((event.currentTarget as HTMLDetailsElement).open) onOpen(); }}>
              <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-lg border border-brand-500/30 bg-brand-500/10 px-3 py-1.5 text-[11px] font-semibold text-brand-200 transition hover:bg-brand-500/20 [&::-webkit-details-marker]:hidden">
                <FileText className="h-3 w-3" /> Abrir material
                <ChevronDown className="h-3 w-3 transition group-open:rotate-180" />
              </summary>
              <div className="mt-3 border-t border-surface-border pt-4">
                {cache?.loading && (
                  <p className="flex items-center gap-2 text-xs text-ink-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando material da aula…</p>
                )}
                {cache?.error && <p className="text-xs text-red-300">{cache.error}</p>}
                {cache?.data?.material ? (
                  <MaterialPanel
                    material={cache.data.material}
                    lessonTitle={lesson.title}
                    stale={cache.data.stale}
                    onSeek={(seconds) => onSeek(lesson.id, seconds)}
                  />
                ) : !cache?.loading && !cache?.error ? (
                  <p className="text-xs text-ink-muted">Material individual não disponível.</p>
                ) : null}
              </div>
            </details>
          )}
        </div>
      </div>
      {!hasMaterial && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-border/60 px-4 py-2.5 text-[11px] text-ink-faint">
          <span>Esta aula ainda não possui material do Assistente de Estudos.</span>
          {lesson.hasVideo && (
            <button type="button" onClick={() => onNavigate(lesson.id, 0)} className="font-semibold text-brand-300 hover:text-brand-200">
              Abrir aula e processar →
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function CornerIcon() {
  return <span className="text-ink-faint">↳</span>;
}
