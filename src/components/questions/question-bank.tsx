"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleX,
  Filter,
  RotateCcw,
  Search,
  Sparkles,
  CheckSquare,
  XSquare,
  Square,
} from "lucide-react";
import { Badge, Button, Card, EmptyState, Input, Select } from "@/components/ui";
import { MathText } from "@/components/study-material/math-text";
import { apiFetch } from "@/lib/client/api";
import type { QuestionListResponse, StudentQuestion, TaxonomyResponse } from "./types";
import { QuestionBankTabs } from "./question-bank-tabs";
import { useQuestionSelection } from "@/lib/questions/selection-hook";

type Mode = "all" | "favorites" | "wrong";

type Filters = {
  q: string;
  institutionId: string;
  subjectId: string;
  topicId: string;
  subtopicId: string;
  year: string;
  difficulty: string;
  sort: string;
  origem: string;
  resolved: string;
  result: string;
};

const emptyFilters: Filters = {
  q: "",
  institutionId: "",
  subjectId: "",
  topicId: "",
  subtopicId: "",
  year: "",
  difficulty: "",
  sort: "",
  origem: "",
  resolved: "",
  result: "",
};

const difficultyLabels: Record<string, string> = { facil: "Fácil", medio: "Médio", dificil: "Difícil" };

function filtersFromUrl(): Filters {
  if (typeof window === "undefined") return emptyFilters;
  const params = new URLSearchParams(window.location.search);
  return {
    ...emptyFilters,
    q: params.get("q") ?? "",
    institutionId: params.get("institutionId") ?? "",
    subjectId: params.get("subjectId") ?? "",
    topicId: params.get("topicId") ?? "",
    subtopicId: params.get("subtopicId") ?? "",
    year: params.get("year") ?? "",
    difficulty: params.get("difficulty") ?? "",
    sort: params.get("sort") ?? "",
    origem: params.get("origem") ?? "",
  };
}

function pageFromUrl(): number {
  if (typeof window === "undefined") return 1;
  const raw = Number(new URLSearchParams(window.location.search).get("page"));
  return Number.isFinite(raw) && raw >= 1 ? Math.trunc(raw) : 1;
}

/** Mesmos parâmetros usados pela listagem e pela navegação "próxima questão". */
function buildListParams(filters: Filters, mode: Mode, page: number): URLSearchParams {
  const params = new URLSearchParams({ page: String(page), pageSize: "12" });
  if (filters.q) params.set("q", filters.q);
  if (filters.institutionId) params.set("institutionId", filters.institutionId);
  if (filters.subjectId) params.set("subjectId", filters.subjectId);
  if (filters.subtopicId) params.set("topicId", filters.subtopicId);
  else if (filters.topicId) params.set("topicId", filters.topicId);
  if (filters.year) params.set("year", filters.year);
  if (filters.difficulty) params.set("difficulty", filters.difficulty);
  if (filters.sort) params.set("sort", filters.sort);
  if (filters.origem) params.set("origem", filters.origem);
  if (mode === "favorites") params.set("favoritas", "1");
  if (mode === "wrong") {
    params.set("resolvidas", "sim");
    params.set("resultado", "erros");
  } else {
    if (filters.resolved) params.set("resolvidas", filters.resolved);
    if (filters.result) params.set("resultado", filters.result);
  }
  return params;
}

export function QuestionBank({ mode = "all" }: { mode?: Mode }) {
  const [taxonomy, setTaxonomy] = useState<TaxonomyResponse | null>(null);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<QuestionListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [urlReady, setUrlReady] = useState(false);

  const { selectedIds, hasSelection, isSelecting, mode: selectMode, selectQuestion, deselectAll, toggleMode } = useQuestionSelection({
    mode: "none",
  });

  // Lê os filtros da URL somente após montar, evitando divergência de hidratação.
  useEffect(() => {
    const fromUrl = filtersFromUrl();
    setFilters(fromUrl);
    setSearch(fromUrl.q);
    setPage(pageFromUrl());
    setUrlReady(true);
  }, []);

  useEffect(() => {
    apiFetch<TaxonomyResponse>("/api/questoes/taxonomia")
      .then(setTaxonomy)
      .catch(() => setTaxonomy(null));
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((current) => (current.q === search.trim() ? current : { ...current, q: search.trim() }));
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);

  const subject = useMemo(
    () => taxonomy?.subjects.find((item) => item.id === filters.subjectId) ?? null,
    [taxonomy, filters.subjectId],
  );
  const topic = useMemo(
    () => subject?.questionTopics.find((item) => item.id === filters.topicId) ?? null,
    [subject, filters.topicId],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = buildListParams(filters, mode, page);

    try {
      setData(await apiFetch<QuestionListResponse>(`/api/questoes?${params.toString()}`));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Não foi possível carregar as questões.");
    } finally {
      setLoading(false);
    }
  }, [filters, mode, page]);

  useEffect(() => {
    if (urlReady) void load();
  }, [load, urlReady]);

  const update = (patch: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setPage(1);
  };

  const toggleFavorite = async (question: StudentQuestion) => {
    setData((current) =>
      current
        ? {
            ...current,
            questions: current.questions.map((item) =>
              item.id === question.id ? { ...item, favorited: !item.favorited } : item,
            ),
          }
        : current,
    );
    try {
      const result = await apiFetch<{ favorited: boolean }>(`/api/questoes/${question.id}/favorito`, { method: "POST" });
      setData((current) =>
        current
          ? {
              ...current,
              questions: current.questions.map((item) =>
                item.id === question.id ? { ...item, favorited: result.favorited } : item,
              ),
            }
          : current,
      );
    } catch {
      setData((current) =>
        current
          ? {
              ...current,
              questions: current.questions.map((item) =>
                item.id === question.id ? { ...item, favorited: question.favorited } : item,
              ),
            }
          : current,
      );
    }
  };

  const clearFilters = () => {
    setSearch("");
    setFilters(emptyFilters);
    setPage(1);
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const hasFilters = Object.values(filters).some(Boolean);
  const listPath =
    mode === "favorites" ? "/banco-questoes/favoritas" : mode === "wrong" ? "/banco-questoes/caderno-erros" : "/banco-questoes";
  const listQuery = useMemo(() => {
    const params = buildListParams(filters, mode, page);
    params.set("voltar", listPath);
    return params.toString();
  }, [filters, mode, page, listPath]);

  const titles: Record<Mode, { title: string; description: string }> = {
    all: {
      title: "Banco de Questões",
      description: "Questões de provas oficiais, organizadas por instituição, matéria e assunto.",
    },
    favorites: {
      title: "Questões favoritas",
      description: "Sua lista pessoal para revisar depois. Só você vê estas questões.",
    },
    wrong: {
      title: "Caderno de erros",
      description: "Questões que você errou. Refaça no seu ritmo e acompanhe a evolução.",
    },
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow mb-3">Estudar</p>
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">{titles[mode].title}</h1>
        <p className="mt-3 max-w-2xl text-sm text-ink-muted">{titles[mode].description}</p>

        {/* Toolbar de seleção múltipla */}
        {isSelecting && (
          <div className="flex items-center gap-2 mt-3">
            <Button size="sm" onClick={() => toggleMode(undefined)}>
              <CheckSquare className="h-3.5 w-3.5 mr-1" /> Selecionados: {selectedIds.size}
            </Button>
            <Button size="sm" onClick={() => toggleMode(undefined)}>
              <XSquare className="h-3.5 w-3.5 mr-1" /> Cancelar
            </Button>
          </div>
        )}

        {/* Botão "Selecionar" para entrar no modo de seleção */}
        {!isSelecting && (
          <Button size="sm" onClick={() => toggleMode("multiple")} className="flex items-center gap-1">
            <CheckSquare className="h-3.5 w-3.5" /> Selecionar
          </Button>
        )}
      </header>

      <QuestionBankTabs />

      <Card className="p-4 sm:p-5">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Buscar por palavra-chave no enunciado…"
                className="pl-10"
                aria-label="Buscar questões"
              />
            </div>
            <Button variant="ghost" onClick={clearFilters} disabled={!hasFilters && !search} className="shrink-0">
              <RotateCcw className="h-4 w-4" /> Limpar filtros
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select
              value={filters.institutionId}
              onChange={(event) => update({ institutionId: event.target.value })}
              aria-label="Instituição"
            >
              <option value="">Todas as instituições</option>
              {taxonomy?.institutions.map((institution) => (
                <option key={institution.id} value={institution.id}>
                  {institution.name}
                </option>
              ))}
            </Select>

            <Select
              value={filters.subjectId}
              onChange={(event) => update({ subjectId: event.target.value, topicId: "", subtopicId: "" })}
              aria-label="Matéria"
            >
              <option value="">Todas as matérias</option>
              {taxonomy?.subjects
                .filter((item) => item.questionTopics.length > 0)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
            </Select>

            <Select
              value={filters.topicId}
              onChange={(event) => update({ topicId: event.target.value, subtopicId: "" })}
              disabled={!subject}
              aria-label="Assunto"
            >
              <option value="">Todos os assuntos</option>
              {subject?.questionTopics.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>

            <Select
              value={filters.subtopicId}
              onChange={(event) => update({ subtopicId: event.target.value })}
              disabled={!topic?.children?.length}
              aria-label="Subassunto"
            >
              <option value="">Todos os subassuntos</option>
              {topic?.children?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>

            <Input
              value={filters.year}
              onChange={(event) => update({ year: event.target.value.replace(/\D/g, "").slice(0, 4) })}
              placeholder="Ano (ex.: 2019)"
              inputMode="numeric"
              aria-label="Ano"
            />

            <Select
              value={filters.difficulty}
              onChange={(event) => update({ difficulty: event.target.value })}
              aria-label="Dificuldade"
            >
              <option value="">Todas as dificuldades</option>
              <option value="facil">Fácil</option>
              <option value="medio">Médio</option>
              <option value="dificil">Difícil</option>
            </Select>

            <Select
              value={filters.sort}
              onChange={(event) => update({ sort: event.target.value })}
              aria-label="Ordenação"
            >
              <option value="">Ordenação padrão</option>
              <option value="dificuldade_asc">Dificuldade: fácil → difícil</option>
              <option value="dificuldade_desc">Dificuldade: difícil → fácil</option>
            </Select>

            <Select
              value={filters.origem}
              onChange={(event) => update({ origem: event.target.value })}
              aria-label="Origem da questão"
            >
              <option value="">Todas as origens</option>
              <option value="plataforma">Da plataforma</option>
              <option value="externa">Externas (importadas)</option>
            </Select>

            {mode === "all" && (
              <>
                <Select
                  value={filters.resolved}
                  onChange={(event) => update({ resolved: event.target.value })}
                  aria-label="Status de resolução"
                >
                  <option value="">Todas as questões</option>
                  <option value="nao">Não resolvidas</option>
                  <option value="sim">Resolvidas</option>
                </Select>
                <Select
                  value={filters.result}
                  onChange={(event) => update({ result: event.target.value })}
                  aria-label="Resultado"
                >
                  <option value="">Todos os resultados</option>
                  <option value="acertos">Acertadas</option>
                  <option value="erros">Erradas</option>
                </Select>
              </>
            )}
          </div>
        </div>
      </Card>

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</div>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          {loading && !data ? "Carregando questões…" : `${data?.total ?? 0} questão(ões) encontrada(s)`}
        </p>
        {data && data.total > 0 && (
          <p className="flex items-center gap-1.5 text-xs text-ink-faint">
            <Filter className="h-3.5 w-3.5" /> Página {data.page} de {totalPages}
          </p>
        )}
      </div>

      {loading && !data ? (
        <div className="grid gap-4">
          {[0, 1, 2].map((index) => (
            <div key={index} className="card h-36 animate-pulse bg-white/[0.03]" />
          ))}
        </div>
      ) : data && data.questions.length ? (
        <div className="grid gap-4">
          {data.questions.map((question) => (
            <Card key={question.id} className="group relative p-5 transition hover:border-brand-500/30 sm:p-6">
              <div className="flex flex-wrap items-center gap-2 pr-10">
                {question.institution && <Badge tone="brand">{question.institution.name}</Badge>}
                {question.year && <Badge tone="neutral">{question.year}</Badge>}
                {question.subject && (
                  <Badge tone="aqua" className="border-aqua-400/20">
                    {question.subject.name}
                  </Badge>
                )}
                {question.topic && <Badge tone="neutral">{question.topic.name}</Badge>}
                <Badge tone="neutral">{difficultyLabels[question.difficulty] ?? question.difficulty}</Badge>
                {question.progress ? (
                  question.progress.correct ? (
                    <Badge tone="green">
                      <CircleCheck className="h-3 w-3" /> Acertou
                    </Badge>
                  ) : (
                    <Badge tone="red">
                      <CircleX className="h-3 w-3" /> Errou
                    </Badge>
                  )
                ) : (
                  <Badge tone="neutral">Não resolvida</Badge>
                )}
                {/* Checkbox de seleção múltipla */}
                {isSelecting && (
                  <button
                    type="button"
                    onClick={() => selectQuestion(question.id)}
                    className="absolute right-2 top-2 rounded bg-surface/50 hover:bg-surface/80 p-1.5 transition text-ink-faint flex items-center justify-center h-7 w-7"
                    aria-label={selectedIds.has(question.id) ? "Deselecionar questão" : "Selecionar questão"}
                  >
                    {selectedIds.has(question.id) ? <CheckSquare className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => void toggleFavorite(question)}
                className="absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-xl border border-surface-border bg-surface/60 text-ink-faint transition hover:border-brand-500/40 hover:text-brand-200"
                aria-label={question.favorited ? "Remover dos favoritos" : "Favoritar questão"}
              >
                {question.favorited ? <BookmarkCheck className="h-4 w-4 text-brand-300" /> : <Bookmark className="h-4 w-4" />}
              </button>

              <Link href={`/banco-questoes/${question.id}?${listQuery}`} className="mt-3 block">
                <div className="line-clamp-4 text-sm leading-relaxed text-ink">
                  <MathText text={question.statement} />
                </div>
                {question.assets
                  .filter((asset) => asset.mimeType?.startsWith("image/"))
                  .map((asset) => (
                    <img
                      key={asset.id}
                      src={`/api/questoes/assets/${asset.id}`}
                      alt={asset.caption ?? "Imagem da questão"}
                      className="mt-2 max-h-[170px] w-auto max-w-full rounded-lg border border-surface-border bg-white/5 object-contain"
                      loading="lazy"
                      decoding="async"
                    />
                  ))}
                <div className="mt-4 flex items-center gap-3 text-xs text-ink-faint">
                  <span>Questão {question.originalNumber ?? "—"}</span>
                  {question.exam?.name && <span>· {question.exam.name}</span>}
                  {question._count.assets > 0 && <span>· {question._count.assets} imagem(ns)</span>}
                  <span className="ml-auto inline-flex items-center gap-1 text-brand-300 opacity-0 transition group-hover:opacity-100">
                    Resolver <ChevronRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </Link>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<Sparkles className="h-7 w-7" />}
          title={mode === "favorites" ? "Nenhuma questão favorita ainda" : mode === "wrong" ? "Seu caderno de erros está vazio" : "Nenhuma questão encontrada"}
          description={
            mode === "favorites"
              ? "Ao resolver uma questão, toque no ícone de marcador para salvá-la aqui."
              : mode === "wrong"
                ? "As questões que você errar aparecem automaticamente neste caderno."
                : "Ajuste os filtros ou aguarde a aprovação de novas provas pelo administrador."
          }
        />
      )}

      {data && data.total > data.pageSize && (
        <div className="flex items-center justify-between gap-3">
          <Button variant="ghost" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))}>
            <ChevronLeft className="h-4 w-4" /> Anterior
          </Button>
          <span className="text-xs text-ink-muted">
            {page} / {totalPages}
          </span>
          <Button variant="ghost" size="sm" disabled={page >= totalPages || loading} onClick={() => setPage((current) => current + 1)}>
            Próxima <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
  );
}
