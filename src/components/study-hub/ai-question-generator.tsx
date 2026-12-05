"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, BrainCircuit, CheckCircle2, Loader2, Sparkles, Wand2 } from "lucide-react";
import { Alert, Badge, Button, Card, Select } from "@/components/ui";
import type { TaxonomyResponse } from "@/components/questions/types";
import { apiFetch, ApiRequestError } from "@/lib/client/api";
import type { ActivityDifficulty, ActivityListResponse, ActivitySummary } from "@/lib/questions/activities/types";
import type { QuestionDifficulty } from "@/lib/questions/generation/types";

const DIFFICULTY_OPTIONS: Array<{ value: QuestionDifficulty; label: string; help: string }> = [
  { value: "facil", label: "Fácil", help: "Conceitos e aplicações diretas" },
  { value: "medio", label: "Médio", help: "Interpretação e associação" },
  { value: "dificil", label: "Difícil", help: "Raciocínio e problemas complexos" },
];

const DIFFICULTY_LABEL: Record<ActivityDifficulty, string> = {
  facil: "Fácil",
  medio: "Médio",
  dificil: "Difícil",
  misto: "Misto",
};

const COUNT_OPTIONS = [3, 5, 10];

function formatWhen(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
}

function ActivityCard({ activity }: { activity: ActivitySummary }) {
  const done = activity.status === "completed";
  return (
    <Link
      href={`/estudos/atividades/${activity.id}`}
      className="group flex min-w-[230px] flex-1 flex-col gap-2 rounded-2xl border border-surface-border bg-white/[0.02] p-4 transition hover:border-white/20 hover:bg-white/[0.04]"
    >
      <div className="flex items-center gap-2">
        <span className="h-2 w-2 rounded-full" style={{ background: activity.subject.accent ?? "#8b70ff" }} />
        <span className="truncate text-[11px] text-ink-faint">{activity.subject.name}</span>
        <span className="ml-auto shrink-0 text-[10px] text-ink-faint">{formatWhen(activity.createdAt)}</span>
      </div>
      <p className="line-clamp-2 text-sm font-semibold">
        {activity.kind === "module_review"
          ? activity.title ?? "Fechamento de módulo"
          : `${activity.topic?.name ?? activity.subject.name} · ${DIFFICULTY_LABEL[activity.difficulty]}`}
      </p>
      <div className="mt-auto flex items-center justify-between text-[10px] text-ink-faint">
        <span>
          {activity.questionCount} questão(ões)
          {done ? ` · ${activity.correctCount}/${activity.questionCount} acertos` : ` · ${activity.answeredCount} respondida(s)`}
        </span>
        <span className="inline-flex items-center gap-1 font-semibold text-brand-300 transition group-hover:gap-2">
          {done ? `${activity.scorePercent}%` : "Continuar"} <ArrowRight className="h-3 w-3" />
        </span>
      </div>
    </Link>
  );
}

export function AiQuestionGenerator() {
  const router = useRouter();
  const [taxonomy, setTaxonomy] = useState<TaxonomyResponse | null>(null);
  const [activities, setActivities] = useState<ActivitySummary[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [metaLoading, setMetaLoading] = useState(true);

  const [subjectId, setSubjectId] = useState("");
  const [topicId, setTopicId] = useState("");
  const [difficulty, setDifficulty] = useState<QuestionDifficulty>("medio");
  const [count, setCount] = useState(5);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      apiFetch<TaxonomyResponse>("/api/questoes/taxonomia"),
      apiFetch<ActivityListResponse>("/api/questoes/atividades?limit=6"),
    ])
      .then(([tax, list]) => {
        if (!active) return;
        setTaxonomy(tax);
        setActivities(list.activities);
        setEnabled(list.enabled);
        if (tax.subjects.length) setSubjectId((current) => current || tax.subjects[0]!.id);
      })
      .catch((requestError) => {
        if (!active) return;
        setError(requestError instanceof ApiRequestError ? requestError.message : "Não foi possível carregar as matérias.");
      })
      .finally(() => {
        if (active) setMetaLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedSubject = useMemo(
    () => taxonomy?.subjects.find((subject) => subject.id === subjectId) ?? null,
    [taxonomy, subjectId],
  );

  const canGenerate = enabled && !generating && Boolean(subjectId);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canGenerate) return;
    setGenerating(true);
    setError("");
    try {
      const result = await apiFetch<{ activity: { id: string } }>("/api/questoes/atividades", {
        method: "POST",
        body: JSON.stringify({
          subjectId,
          topicId: topicId || null,
          difficulty,
          count,
        }),
      });
      router.push(`/estudos/atividades/${result.activity.id}`);
    } catch (requestError) {
      setError(
        requestError instanceof ApiRequestError
          ? requestError.message
          : "Não foi possível gerar as questões agora. Tente novamente.",
      );
    } finally {
      setGenerating(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow flex items-center gap-1.5">
            <Wand2 className="h-3.5 w-3.5" /> Atividade sob medida
          </p>
          <h2 className="section-title mt-1">Gere questões com IA</h2>
        </div>
        <Badge tone="brand">
          <Sparkles className="h-3 w-3" /> Personalizada
        </Badge>
      </div>

      <Card className="overflow-hidden p-0">
        <div className="border-b border-surface-border bg-gradient-to-r from-brand-500/10 via-aqua-500/[0.06] to-transparent px-5 py-4">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <BrainCircuit className="h-4 w-4 text-brand-300" />
            Escolha o conteúdo e a dificuldade
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
            A Luminn cria questões inéditas, com gabarito e explicação. O passo a passo pode ser gerado sob demanda depois que você finalizar a atividade.
          </p>
        </div>

        <form onSubmit={submit} className="space-y-3 p-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-sm">
              <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Matéria</span>
              <Select
                value={subjectId}
                onChange={(event) => {
                  setSubjectId(event.target.value);
                  setTopicId("");
                }}
                disabled={metaLoading || !taxonomy?.subjects.length || generating}
                aria-label="Matéria da atividade"
              >
                {(taxonomy?.subjects ?? []).map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                  </option>
                ))}
              </Select>
            </label>

            <label className="block text-sm">
              <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Assunto</span>
              <Select
                value={topicId}
                onChange={(event) => setTopicId(event.target.value)}
                disabled={!selectedSubject || generating}
                aria-label="Assunto da atividade"
              >
                <option value="">Deixar a IA escolher</option>
                {(selectedSubject?.questionTopics ?? []).map((topic) => (
                  <optgroup key={topic.id} label={topic.name}>
                    <option value={topic.id}>{topic.name}</option>
                    {(topic.children ?? []).map((child) => (
                      <option key={child.id} value={child.id}>
                        {child.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            </label>

            <label className="block text-sm">
              <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Dificuldade</span>
              <Select
                value={difficulty}
                onChange={(event) => setDifficulty(event.target.value as QuestionDifficulty)}
                disabled={generating}
                aria-label="Dificuldade da atividade"
              >
                {DIFFICULTY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label} — {option.help}
                  </option>
                ))}
              </Select>
            </label>

            <label className="block text-sm">
              <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Quantidade</span>
              <Select
                value={count}
                onChange={(event) => setCount(Number(event.target.value))}
                disabled={generating}
                aria-label="Quantidade de questões"
              >
                {COUNT_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {value} questões
                  </option>
                ))}
              </Select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={generating} disabled={!canGenerate || metaLoading}>
              <Sparkles className="h-4 w-4" /> Gerar questões
            </Button>
            {generating && (
              <span className="inline-flex items-center gap-2 text-[11px] text-ink-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-300" />
                Gerando e revisando o gabarito… isso pode levar até 1 minuto.
              </span>
            )}
            {!generating && <span className="text-[11px] text-ink-faint">Questões inéditas, sem vínculo com provas oficiais.</span>}
          </div>
        </form>
      </Card>

      {metaLoading && (
        <div className="flex items-center gap-2 text-[11px] text-ink-faint">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando matérias e atividades…
        </div>
      )}

      {!enabled && !metaLoading && (
        <Alert tone="info">
          A geração por IA está desativada no momento. Você ainda pode consultar suas atividades anteriores abaixo.
        </Alert>
      )}

      {error && <Alert tone="error">{error}</Alert>}

      {activities.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <CheckCircle2 className="h-4 w-4 text-brand-300" /> Atividades geradas
            </h3>
            <Link href="/estudos/atividades" className="text-[11px] font-semibold text-brand-300 hover:underline">
              Ver todas
            </Link>
          </div>
          <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
            {activities.map((activity) => (
              <ActivityCard key={activity.id} activity={activity} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
