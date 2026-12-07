"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Bot,
  CheckCircle2,
  ChevronRight,
  CircleX,
  Loader2,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { Badge, Button, Card } from "@/components/ui";
import { MathFormula, MathText } from "@/components/study-material/math-text";
import { apiFetch } from "@/lib/client/api";
import type { QuestionAsset, QuestionDetail } from "./types";

type AnswerResult = {
  correct: boolean;
  correctOption: string;
  resolution: string | null;
  explanation: string | null;
  duplicated?: boolean;
};

const difficultyLabels: Record<string, string> = { facil: "Fácil", medio: "Médio", dificil: "Difícil" };

type NextQuestion = { nextId: string | null; position: number | null; total: number };

function originLabel(origin: string): string {
  return ["lesson", "module", "manual"].includes(origin) ? "Da plataforma" : "Externa";
}

function assetKindLabel(kind: string): string {
  const labels: Record<string, string> = {
    image: "Imagem",
    graph: "Gráfico",
    table: "Tabela",
    formula: "Fórmula",
    support_text: "Texto de apoio",
  };
  return labels[kind] ?? "Material";
}

function AssetView({ asset }: { asset: QuestionAsset }) {
  if (asset.kind === "support_text") {
    return (
      <div className="rounded-xl border border-surface-border bg-white/[0.03] p-4 text-sm leading-relaxed text-ink-muted">
        <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-ink-faint">Texto de apoio</p>
        <div className="whitespace-pre-wrap"><MathText text={asset.content ?? ""} /></div>
      </div>
    );
  }
  if (asset.kind === "formula") {
    return <MathFormula expression={asset.content ?? ""} />;
  }
  if (asset.mimeType?.startsWith("image/")) {
    return (
      <figure className="space-y-2">
        <img
          src={`/api/questoes/assets/${asset.id}`}
          alt={asset.caption ?? `${assetKindLabel(asset.kind)} da questão`}
          loading="lazy"
          decoding="async"
          className="mx-auto max-h-[460px] w-auto max-w-full rounded-xl border border-surface-border bg-white/5 object-contain"
        />
        <figcaption className="text-center text-[11px] text-ink-faint">
          {asset.caption || assetKindLabel(asset.kind)}
        </figcaption>
      </figure>
    );
  }
  if (asset.content) {
    return <div className="rounded-xl border border-surface-border bg-white/[0.03] p-4 text-sm text-ink-muted"><MathText text={asset.content} /></div>;
  }
  return null;
}

export function QuestionSolve({ id }: { id: string }) {
  const router = useRouter();
  const [question, setQuestion] = useState<QuestionDetail | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [favorited, setFavorited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [explaining, setExplaining] = useState<"normal" | "simplificada" | null>(null);
  const [explanation, setExplanation] = useState<string | null>(null);
  const [explanationError, setExplanationError] = useState<string | null>(null);
  const [listContext, setListContext] = useState({ search: "", backHref: "/banco-questoes" });
  const [nextQuestion, setNextQuestion] = useState<NextQuestion | null>(null);
  const [nextLoading, setNextLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setQuestion(null);
    setResult(null);
    setSelected(null);
    setExplanation(null);
    setExplanationError(null);
    try {
      const response = await apiFetch<{ question: QuestionDetail }>(`/api/questoes/${id}`);
      setQuestion(response.question);
      setFavorited(response.question.favorited);
      if (response.question.answered) {
        setSelected(response.question.progress?.lastSelected ?? null);
        if (response.question.correctOption) {
          setResult({
            correct: Boolean(response.question.progress?.correct),
            correctOption: response.question.correctOption,
            resolution: response.question.resolution,
            explanation: response.question.explanation,
          });
        }
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Não foi possível carregar a questão.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Herda os filtros/ordenação do Banco de Questões para "voltar" e "próxima".
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const voltar = params.get("voltar");
    const backPath = voltar && /^\/banco-questoes(?:\/|$)/.test(voltar) ? voltar : "/banco-questoes";
    const backParams = new URLSearchParams(params);
    backParams.delete("voltar");
    const backSearch = backParams.toString();
    setListContext({
      search: window.location.search,
      backHref: backSearch ? `${backPath}?${backSearch}` : backPath,
    });
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    setNextLoading(true);
    setNextQuestion(null);
    const search = window.location.search;
    const suffix = search ? `&${search.slice(1)}` : "";
    apiFetch<NextQuestion>(`/api/questoes/proxima?id=${encodeURIComponent(id)}${suffix}`)
      .then((response) => {
        if (!cancelled) setNextQuestion(response);
      })
      .catch(() => {
        if (!cancelled) setNextQuestion(null);
      })
      .finally(() => {
        if (!cancelled) setNextLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const toggleFavorite = async () => {
    setFavorited((current) => !current);
    try {
      const response = await apiFetch<{ favorited: boolean }>(`/api/questoes/${id}/favorito`, { method: "POST" });
      setFavorited(response.favorited);
    } catch {
      setFavorited((current) => !current);
    }
  };

  const confirm = async () => {
    if (!selected || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await apiFetch<AnswerResult>(`/api/questoes/${id}/resposta`, {
        method: "POST",
        body: JSON.stringify({ selectedOption: selected }),
      });
      setResult(response);
      setQuestion((current) =>
        current
          ? {
              ...current,
              answered: true,
              progress: {
                correct: response.correct,
                attemptCount: (current.progress?.attemptCount ?? 0) + (response.duplicated ? 0 : 1),
                lastAt: new Date().toISOString(),
                lastSelected: selected,
              },
            }
          : current,
      );
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Não foi possível registrar sua resposta.");
    } finally {
      setSubmitting(false);
    }
  };

  const askExplanation = async (mode: "normal" | "simplificada") => {
    if (explaining) return;
    setExplaining(mode);
    setExplanationError(null);
    setExplanation(null);
    try {
      const response = await apiFetch<{ explanation: string; cached: boolean }>(`/api/questoes/${id}/explicacao`, {
        method: "POST",
        body: JSON.stringify({ mode }),
      });
      setExplanation(response.explanation);
    } catch (requestError) {
      setExplanationError(requestError instanceof Error ? requestError.message : "Não foi possível gerar a explicação.");
    } finally {
      setExplaining(null);
    }
  };

  const retry = () => {
    setResult(null);
    setSelected(null);
    setExplanation(null);
    setExplanationError(null);
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="card h-10 w-40 animate-pulse bg-white/[0.03]" />
        <div className="card h-72 animate-pulse bg-white/[0.03]" />
      </div>
    );
  }

  if (error && !question) {
    return (
      <div className="space-y-4">
        <Link href={listContext.backHref} className="inline-flex items-center gap-2 text-sm text-ink-muted transition hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Voltar ao banco
        </Link>
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</div>
      </div>
    );
  }

  if (!question) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={listContext.backHref} className="inline-flex items-center gap-2 text-sm text-ink-muted transition hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Voltar ao banco
        </Link>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => void toggleFavorite()}>
            {favorited ? <BookmarkCheck className="h-4 w-4 text-brand-300" /> : <Bookmark className="h-4 w-4" />}
            {favorited ? "Favorita" : "Favoritar"}
          </Button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-5">
          <Card className="p-5 sm:p-7">
            <div className="flex flex-wrap items-center gap-2">
              {question.institution && <Badge tone="brand">{question.institution.name}</Badge>}
              {question.year && <Badge tone="neutral">{question.year}</Badge>}
              {question.subject && <Badge tone="aqua">{question.subject.name}</Badge>}
              {question.topic && <Badge tone="neutral">{question.topic.name}</Badge>}
              <Badge tone="neutral">{difficultyLabels[question.difficulty] ?? question.difficulty}</Badge>
              {question.originalNumber && <span className="text-xs text-ink-faint">Questão {question.originalNumber}</span>}
            </div>

            <div className="mt-5 space-y-4 text-[15px] leading-relaxed text-ink">
              <MathText text={question.statement} />
              {question.assets
                .filter((asset) => asset.kind !== "formula")
                .map((asset) => <AssetView key={asset.id} asset={asset} />)}
              {question.assets
                .filter((asset) => asset.kind === "formula")
                .map((asset) => <AssetView key={asset.id} asset={asset} />)}
            </div>

            <div className="mt-6 space-y-2.5">
              {question.alternatives.map((alternative) => {
                const isSelected = selected === alternative.key;
                const isCorrect = result?.correctOption === alternative.key;
                const isWrongSelection = Boolean(result && isSelected && !isCorrect);
                return (
                  <button
                    key={alternative.key}
                    type="button"
                    disabled={Boolean(result)}
                    onClick={() => setSelected(alternative.key)}
                    className={[
                      "flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left text-sm transition",
                      isCorrect
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
                        : isWrongSelection
                          ? "border-red-500/40 bg-red-500/10 text-red-100"
                          : isSelected
                            ? "border-brand-500/50 bg-brand-500/10 text-ink"
                            : "border-surface-border bg-white/[0.02] text-ink-muted hover:border-brand-500/30 hover:text-ink",
                      result ? "cursor-default" : "cursor-pointer",
                    ].join(" ")}
                    aria-pressed={isSelected}
                  >
                    <span
                      className={[
                        "mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg border text-[11px] font-bold",
                        isCorrect
                          ? "border-emerald-400/50 bg-emerald-400/20 text-emerald-200"
                          : isWrongSelection
                            ? "border-red-400/50 bg-red-400/20 text-red-200"
                            : isSelected
                              ? "border-brand-400/60 bg-brand-500/20 text-brand-100"
                              : "border-surface-border bg-white/5 text-ink-faint",
                      ].join(" ")}
                    >
                      {alternative.key}
                    </span>
                    <span className="min-w-0 flex-1"><MathText text={alternative.text} /></span>
                    {isCorrect && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />}
                    {isWrongSelection && <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />}
                  </button>
                );
              })}
            </div>

            {error && <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</div>}

            <div className="mt-5 flex flex-wrap items-center gap-3">
              {!result ? (
                <Button onClick={() => void confirm()} disabled={!selected || submitting}>
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />} Confirmar resposta
                </Button>
              ) : (
                <Button variant="ghost" onClick={retry}>
                  <RotateCcw className="h-4 w-4" /> Refazer questão
                </Button>
              )}
              <Button
                variant="ghost"
                onClick={() => {
                  if (nextQuestion?.nextId) router.push(`/banco-questoes/${nextQuestion.nextId}${listContext.search}`);
                }}
                disabled={nextLoading || !nextQuestion?.nextId}
                title={nextQuestion && !nextQuestion.nextId ? "Você chegou à última questão desta lista." : undefined}
              >
                {nextLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ChevronRight className="h-4 w-4" />}
                {nextQuestion && !nextQuestion.nextId ? "Última questão" : "Próxima questão"}
              </Button>
              {nextQuestion?.position != null && nextQuestion.total > 0 && (
                <span className="text-xs text-ink-faint">
                  Questão {nextQuestion.position} de {nextQuestion.total}
                </span>
              )}
              {question.answered && question.progress && (
                <span className="text-xs text-ink-faint">{question.progress.attemptCount} tentativa(s) registrada(s)</span>
              )}
            </div>
          </Card>

          {result && (
            <Card className="p-5 sm:p-7">
              <div
                className={[
                  "flex items-start gap-3 rounded-xl border px-4 py-3",
                  result.correct ? "border-emerald-500/30 bg-emerald-500/10" : "border-red-500/30 bg-red-500/10",
                ].join(" ")}
              >
                {result.correct ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
                ) : (
                  <CircleX className="mt-0.5 h-5 w-5 shrink-0 text-red-300" />
                )}
                <div>
                  <p className={result.correct ? "font-semibold text-emerald-200" : "font-semibold text-red-200"}>
                    {result.correct ? "Você acertou!" : "Você errou."}
                  </p>
                  <p className="mt-1 text-sm text-ink-muted">
                    Alternativa correta: <strong className="text-ink">{result.correctOption}</strong>
                  </p>
                </div>
              </div>

              {result.resolution && (
                <div className="mt-5">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-ink-faint">Resolução</p>
                  <div className="text-sm leading-relaxed text-ink-muted"><MathText text={result.resolution} /></div>
                </div>
              )}

              {result.explanation && (
                <div className="mt-5">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-ink-faint">Explicação do conteúdo</p>
                  <div className="text-sm leading-relaxed text-ink-muted"><MathText text={result.explanation} /></div>
                </div>
              )}

              <div className="mt-6 border-t border-surface-border pt-5">
                <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
                  <Sparkles className="h-4 w-4 text-brand-300" /> Quer entender melhor?
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="ghost" size="sm" onClick={() => void askExplanation("normal")} disabled={Boolean(explaining)}>
                    {explaining === "normal" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
                    Explicar questão
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void askExplanation("simplificada")} disabled={Boolean(explaining)}>
                    {explaining === "simplificada" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    Explicação simplificada
                  </Button>
                </div>
                {explanationError && <p className="mt-3 text-sm text-amber-200">{explanationError}</p>}
                {explanation && (
                  <div className="mt-4 rounded-xl border border-brand-500/20 bg-brand-500/[0.06] p-4 text-sm leading-relaxed text-ink">
                    <MathText text={explanation} />
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>

        <aside className="space-y-4">
          <Card className="p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-ink-faint">Fonte da questão</p>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-ink-faint">Instituição</dt>
                <dd className="text-right font-medium text-ink">{question.institution?.name ?? "Não identificada"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-ink-faint">Prova</dt>
                <dd className="text-right font-medium text-ink">{question.exam?.name ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-ink-faint">Ano</dt>
                <dd className="text-right font-medium text-ink">{question.year ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-ink-faint">Questão original</dt>
                <dd className="text-right font-medium text-ink">{question.originalNumber ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-ink-faint">Origem</dt>
                <dd className="text-right font-medium text-ink">{originLabel(question.origin)}</dd>
              </div>
            </dl>
          </Card>

          <Card className="p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-ink-faint">Seu histórico</p>
            {question.progress ? (
              <div className="mt-3 space-y-2 text-sm">
                <p className={question.progress.correct ? "font-semibold text-emerald-300" : "font-semibold text-red-300"}>
                  {question.progress.correct ? "Última tentativa: acertou" : "Última tentativa: errou"}
                </p>
                <p className="text-xs text-ink-muted">
                  {question.progress.attemptCount} tentativa(s) · {new Date(question.progress.lastAt).toLocaleDateString("pt-BR")}
                </p>
              </div>
            ) : (
              <p className="mt-3 text-sm text-ink-muted">Você ainda não respondeu esta questão.</p>
            )}
            <Link href="/banco-questoes/desempenho" className="mt-4 inline-flex text-xs font-semibold text-brand-300 hover:text-brand-200">
              Ver meu desempenho →
            </Link>
          </Card>
        </aside>
      </div>
    </div>
  );
}
