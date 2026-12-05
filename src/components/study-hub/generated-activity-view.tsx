"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleX,
  Loader2,
  Sparkles,
  Trophy,
} from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, ProgressBar } from "@/components/ui";
import { MathText } from "@/components/study-material/math-text";
import { ApiRequestError, apiFetch } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { ActivityDetail, ActivityDifficulty, ActivityItemView } from "@/lib/questions/activities/types";

const DIFFICULTY_LABEL: Record<ActivityDifficulty, string> = {
  facil: "Fácil",
  medio: "Médio",
  dificil: "Difícil",
  misto: "Misto",
};

function countAnswered(items: ActivityItemView[]): number {
  return items.filter((item) => item.selectedOption).length;
}

function OptionShell({
  letter,
  text,
  state,
  disabled,
  onClick,
}: {
  letter: string;
  text: string;
  state: "idle" | "selected" | "correct" | "wrong";
  disabled?: boolean;
  onClick?: () => void;
}) {
  const className = cn(
    "flex w-full items-start gap-3 rounded-xl border px-3 py-3 text-left text-sm transition",
    state === "correct"
      ? "border-emerald-500/40 bg-emerald-500/[0.08]"
      : state === "wrong"
        ? "border-red-500/40 bg-red-500/[0.08]"
        : state === "selected"
          ? "border-brand-500/50 bg-brand-500/[0.08]"
          : "border-surface-border bg-white/[0.02] hover:border-white/20",
    disabled ? "cursor-default opacity-90" : "cursor-pointer",
  );
  const badge = cn(
    "mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border text-xs font-bold",
    state === "correct"
      ? "border-emerald-400/40 text-emerald-200"
      : state === "wrong"
        ? "border-red-400/40 text-red-200"
        : state === "selected"
          ? "border-brand-400/40 text-brand-200"
          : "border-surface-border text-ink-muted",
  );

  const content = (
    <>
      <span className={badge}>{letter}</span>
      <span className="min-w-0 flex-1 leading-relaxed text-ink">
        <MathText text={text} />
      </span>
      {state === "correct" && <Check className="mt-1 h-4 w-4 shrink-0 text-emerald-300" />}
      {state === "wrong" && <CircleX className="mt-1 h-4 w-4 shrink-0 text-red-300" />}
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} disabled={disabled} className={className} aria-pressed={state === "selected"}>
        {content}
      </button>
    );
  }
  return <div className={className}>{content}</div>;
}

function ScoreCard({ activity }: { activity: ActivityDetail }) {
  const wrong = activity.questionCount - activity.correctCount;
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center gap-6 bg-gradient-to-r from-brand-500/10 via-aqua-500/[0.06] to-transparent px-5 py-6">
        <div className="grid h-20 w-20 shrink-0 place-items-center rounded-2xl border border-brand-400/25 bg-brand-500/10">
          <div className="text-center">
            <p className="font-display text-2xl font-extrabold text-brand-100">{activity.scorePercent}%</p>
            <p className="text-[9px] uppercase tracking-wider text-ink-faint">aproveitamento</p>
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Trophy className="h-4 w-4 text-amber-300" />
            {activity.kind === "module_review" ? activity.title ?? "Fechamento de módulo" : "Atividade finalizada"}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">
            {activity.subject.name}
            {activity.topic ? ` · ${activity.topic.name}` : ""} · {DIFFICULTY_LABEL[activity.difficulty]}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {activity.kind === "module_review" && <Badge tone="brand">Fechamento de módulo</Badge>}
            <Badge tone="green">{activity.correctCount} acerto(s)</Badge>
            <Badge tone="red">{wrong} erro(s)</Badge>
            <Badge tone="neutral">{activity.answeredCount} de {activity.questionCount} respondida(s)</Badge>
          </div>
        </div>
      </div>
    </Card>
  );
}

export function GeneratedActivityView({ initial }: { initial: ActivityDetail }) {
  const [activity, setActivity] = useState(initial);
  const [index, setIndex] = useState(0);
  const [savingPosition, setSavingPosition] = useState<number | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [reasoningLoading, setReasoningLoading] = useState<number | null>(null);
  const [reasoningErrors, setReasoningErrors] = useState<Record<number, string>>({});
  const [error, setError] = useState("");

  const completed = activity.status === "completed";
  const total = activity.items.length;
  const answered = countAnswered(activity.items);
  const current = activity.items[index];

  const progress = useMemo(() => (total ? Math.round((answered / total) * 100) : 0), [answered, total]);

  const select = async (position: number, selectedOption: string) => {
    if (completed || savingPosition !== null) return;
    const previousItems = activity.items;
    const items = activity.items.map((item) =>
      item.position === position ? { ...item, selectedOption } : item,
    );
    setActivity((currentActivity) => ({ ...currentActivity, items, answeredCount: countAnswered(items) }));
    setSavingPosition(position);
    setError("");

    try {
      await apiFetch(`/api/questoes/atividades/${activity.id}/resposta`, {
        method: "POST",
        body: JSON.stringify({ position, selectedOption }),
      });
    } catch (requestError) {
      setActivity((currentActivity) => ({ ...currentActivity, items: previousItems, answeredCount: countAnswered(previousItems) }));
      setError(requestError instanceof ApiRequestError ? requestError.message : "Não foi possível salvar sua resposta.");
    } finally {
      setSavingPosition(null);
    }
  };

  const askReasoning = async (item: ActivityItemView) => {
    if (reasoningLoading !== null) return;
    setReasoningLoading(item.position);
    setReasoningErrors((currentErrors) => ({ ...currentErrors, [item.position]: "" }));

    try {
      const result = await apiFetch<{ reasoning: string; cached: boolean }>(
        `/api/questoes/atividades/${activity.id}/raciocinio`,
        { method: "POST", body: JSON.stringify({ position: item.position }) },
      );
      setActivity((currentActivity) => ({
        ...currentActivity,
        items: currentActivity.items.map((entry) =>
          entry.position === item.position ? { ...entry, reasoning: result.reasoning } : entry,
        ),
      }));
    } catch (requestError) {
      setReasoningErrors((currentErrors) => ({
        ...currentErrors,
        [item.position]:
          requestError instanceof ApiRequestError
            ? requestError.message
            : "Não foi possível gerar o passo a passo agora.",
      }));
    } finally {
      setReasoningLoading(null);
    }
  };

  const finish = async () => {
    if (completed || finishing || savingPosition !== null) return;
    const missing = total - answered;
    if (
      missing > 0 &&
      !window.confirm(
        `Você deixou ${missing} questão(ões) sem responder. Elas contarão como erro. Deseja finalizar mesmo assim?`,
      )
    ) {
      return;
    }
    setFinishing(true);
    setError("");
    try {
      const result = await apiFetch<{ activity: ActivityDetail }>(`/api/questoes/atividades/${activity.id}/finalizar`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setActivity(result.activity);
      setIndex(0);
    } catch (requestError) {
      setError(requestError instanceof ApiRequestError ? requestError.message : "Não foi possível finalizar a atividade.");
    } finally {
      setFinishing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/estudos"
          className="inline-flex items-center gap-2 rounded-xl border border-surface-border bg-surface/60 px-3 py-2 text-xs font-semibold text-ink-muted transition hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" /> Central de Estudos
        </Link>
        <Link href="/estudos/atividades" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-300 hover:underline">
          Minhas atividades <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <header>
        <p className="eyebrow mb-2 flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5" /> Atividade gerada por IA
        </p>
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">
          {activity.subject.name}
          {activity.topic ? ` · ${activity.topic.name}` : ""}
        </h1>
        <div className="mt-3 flex flex-wrap gap-2">
          <Badge tone="brand">{DIFFICULTY_LABEL[activity.difficulty]}</Badge>
          <Badge tone="neutral">{activity.questionCount} questões</Badge>
          <Badge tone={completed ? "green" : "neutral"}>{completed ? "Finalizada" : "Em andamento"}</Badge>
        </div>
      </header>

      {error && <Alert tone="error">{error}</Alert>}

      {completed ? (
        <div className="space-y-4">
          <ScoreCard activity={activity} />

          {activity.weakTopics.length > 0 && (
            <Card className="p-5">
              <h2 className="text-sm font-semibold">Assuntos para revisar</h2>
              <p className="mt-1 text-[11px] text-ink-muted">Onde você concentrou mais erros nesta atividade.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {activity.weakTopics.map((weak) => (
                  <Badge key={weak.topic} tone="amber">
                    {weak.topic} · {weak.errors}/{weak.total}
                  </Badge>
                ))}
              </div>
            </Card>
          )}

          <div className="space-y-4">
            {activity.items.map((item) => (
              <Card key={item.id} className="p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="neutral">Questão {item.position}</Badge>
                  <Badge tone="aqua">{item.topicName}</Badge>
                  <Badge tone={item.correct ? "green" : "red"}>
                    {item.correct ? "Você acertou" : "Você errou"}
                  </Badge>
                </div>

                <div className="mt-4 text-sm leading-relaxed text-ink">
                  <MathText text={item.statement} />
                </div>

                <div className="mt-4 space-y-2">
                  {item.alternatives.map((alternative) => {
                    const isCorrect = item.correctOption === alternative.key;
                    const isSelected = item.selectedOption === alternative.key;
                    return (
                      <OptionShell
                        key={alternative.key}
                        letter={alternative.key}
                        text={alternative.text}
                        state={isCorrect ? "correct" : isSelected ? "wrong" : "idle"}
                      />
                    );
                  })}
                </div>

                <div className="mt-4 rounded-xl border border-surface-border bg-white/[0.02] p-4 text-sm">
                  <p className="font-semibold text-emerald-200">Gabarito: {item.correctOption}</p>
                  <div className="mt-3">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Por que a resposta está correta</p>
                    <p className="mt-1 leading-relaxed text-ink-muted">
                      <MathText text={item.explanation ?? ""} />
                    </p>
                  </div>

                  <div className="mt-4 border-t border-surface-border pt-3">
                    {item.reasoning ? (
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Passo a passo</p>
                        <p className="mt-1 whitespace-pre-line leading-relaxed text-ink-muted">
                          <MathText text={item.reasoning} />
                        </p>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        loading={reasoningLoading === item.position}
                        disabled={reasoningLoading !== null}
                        onClick={() => void askReasoning(item)}
                      >
                        <Sparkles className="h-4 w-4" /> Gerar passo a passo
                      </Button>
                    )}
                    {reasoningErrors[item.position] && (
                      <p className="mt-2 text-[11px] text-amber-200">{reasoningErrors[item.position]}</p>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/estudos"
              className="inline-flex items-center gap-2 rounded-xl border border-surface-border bg-surface/60 px-4 py-2.5 text-sm font-semibold text-ink-muted transition hover:text-ink"
            >
              <ArrowLeft className="h-4 w-4" /> Voltar à Central
            </Link>
            <Link
              href="/estudos/atividades"
              className="inline-flex items-center gap-2 rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-400"
            >
              Ver todas as atividades <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      ) : !current ? (
        <EmptyState
          icon={<Sparkles className="h-8 w-8" />}
          title="Atividade vazia"
          description="Não há questões nesta atividade. Gere uma nova na Central de Estudos."
        />
      ) : (
        <div className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
              <span>
                {answered} de {total} respondida(s)
              </span>
              <span>Questão {current.position} de {total}</span>
            </div>
            <ProgressBar value={progress} className="mt-2" />
            <div className="mt-3 flex flex-wrap gap-1.5">
              {activity.items.map((item, itemIndex) => {
                const isCurrent = itemIndex === index;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setIndex(itemIndex)}
                    aria-label={`Ir para a questão ${item.position}`}
                    aria-current={isCurrent ? "step" : undefined}
                    className={cn(
                      "grid h-7 w-7 place-items-center rounded-lg border text-[11px] font-semibold transition",
                      isCurrent
                        ? "border-brand-400/60 bg-brand-500/15 text-brand-100"
                        : item.selectedOption
                          ? "border-aqua-500/25 bg-aqua-500/10 text-aqua-200"
                          : "border-surface-border text-ink-faint hover:text-ink",
                    )}
                  >
                    {item.position}
                  </button>
                );
              })}
            </div>
          </Card>

          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="brand">Questão {current.position}</Badge>
              <Badge tone="aqua">{current.topicName}</Badge>
              {savingPosition === current.position && (
                <span className="inline-flex items-center gap-1 text-[10px] text-ink-faint">
                  <Loader2 className="h-3 w-3 animate-spin" /> salvando
                </span>
              )}
            </div>

            <div className="mt-4 text-sm leading-relaxed text-ink sm:text-[15px]">
              <MathText text={current.statement} />
            </div>

            <div className="mt-4 space-y-2">
              {current.alternatives.map((alternative) => (
                <OptionShell
                  key={alternative.key}
                  letter={alternative.key}
                  text={alternative.text}
                  state={current.selectedOption === alternative.key ? "selected" : "idle"}
                  disabled={savingPosition !== null || finishing}
                  onClick={() => void select(current.position, alternative.key)}
                />
              ))}
            </div>

            <p className="mt-4 text-[11px] text-ink-faint">
              O gabarito e as explicações aparecem somente depois de finalizar a atividade.
            </p>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-surface-border bg-surface/60 px-4 py-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIndex((currentIndex) => Math.max(0, currentIndex - 1))}
              disabled={index === 0 || finishing}
            >
              <ChevronLeft className="h-4 w-4" /> Anterior
            </Button>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setIndex((currentIndex) => Math.min(total - 1, currentIndex + 1))}
                disabled={index >= total - 1 || finishing}
              >
                Próxima <ChevronRight className="h-4 w-4" />
              </Button>
              <Button onClick={finish} loading={finishing} disabled={savingPosition !== null}>
                <Check className="h-4 w-4" /> Finalizar atividade
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
