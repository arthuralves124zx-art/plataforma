"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity, BarChart3, CircleCheck, CircleX, Target } from "lucide-react";
import { Badge, Card, EmptyState, ProgressBar } from "@/components/ui";
import { apiFetch } from "@/lib/client/api";
import { QuestionBankTabs } from "./question-bank-tabs";

type Bucket = { correct: number; total: number; percent: number };
type Performance = {
  totals: { resolved: number; correct: number; wrong: number; percent: number; attempts: number };
  byDifficulty: Array<Bucket & { difficulty: string }>;
  subjects: Array<Bucket & { id: string; name: string; accent: string | null }>;
  topics: Array<Bucket & { id: string; name: string }>;
  evolution: Array<{ month: string; correct: number; total: number; percent: number }>;
  history: Array<{
    id: string;
    correct: boolean;
    selectedOption: string;
    createdAt: string;
    question: { id: string; statement: string; year: number | null; subject: { name: string } | null; topic: { name: string } | null };
  }>;
  recommendations: Array<Bucket & { id: string; name: string }>;
};

const difficultyLabels: Record<string, string> = { facil: "Fácil", medio: "Médio", dificil: "Difícil" };

function monthLabel(value: string): string {
  const [year, month] = value.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  return date.toLocaleDateString("pt-BR", { month: "short", year: "2-digit" }).replace(".", "");
}

export function QuestionPerformance() {
  const [data, setData] = useState<Performance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<Performance>("/api/questoes/desempenho")
      .then(setData)
      .catch((requestError) => setError(requestError instanceof Error ? requestError.message : "Não foi possível carregar o desempenho."))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow mb-3">Estudar</p>
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Desempenho nas questões</h1>
        <p className="mt-3 max-w-2xl text-sm text-ink-muted">
          Acompanhe acertos, erros e os assuntos que mais precisam de revisão.
        </p>
      </header>

      <QuestionBankTabs />

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</div>}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((index) => <div key={index} className="card h-28 animate-pulse bg-white/[0.03]" />)}
        </div>
      ) : !data || data.totals.resolved === 0 ? (
        <EmptyState
          icon={<Target className="h-7 w-7" />}
          title="Ainda não há dados de desempenho"
          description="Resolva algumas questões do banco para ver seus acertos, erros e recomendações."
          action={<Link href="/banco-questoes" className="btn-primary px-4 py-2.5 text-sm">Ir para o banco</Link>}
        />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "Questões resolvidas", value: data.totals.resolved, icon: BarChart3 },
              { label: "Acertos", value: data.totals.correct, icon: CircleCheck, tone: "text-emerald-300" },
              { label: "Erros", value: data.totals.wrong, icon: CircleX, tone: "text-red-300" },
              { label: "Aproveitamento", value: `${data.totals.percent}%`, icon: Activity, tone: "text-brand-300" },
            ].map((card) => (
              <Card key={card.label} className="p-5">
                <card.icon className={`mb-4 h-5 w-5 ${card.tone ?? "text-brand-300"}`} />
                <p className="font-display text-2xl font-bold">{card.value}</p>
                <p className="mt-1 text-xs text-ink-muted">{card.label}</p>
              </Card>
            ))}
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="p-5 sm:p-6">
              <h2 className="font-display text-lg font-semibold">Desempenho por matéria</h2>
              <div className="mt-4 space-y-4">
                {data.subjects.map((subject) => (
                  <div key={subject.id}>
                    <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                      <span className="font-medium text-ink">{subject.name}</span>
                      <span className="text-xs text-ink-muted">{subject.correct}/{subject.total} · {subject.percent}%</span>
                    </div>
                    <ProgressBar value={subject.percent} tone={subject.percent >= 60 ? "green" : "brand"} />
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5 sm:p-6">
              <h2 className="font-display text-lg font-semibold">Assuntos para revisar</h2>
              {data.recommendations.length ? (
                <div className="mt-4 space-y-4">
                  {data.recommendations.map((topic) => (
                    <div key={topic.id}>
                      <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                        <Link href={`/banco-questoes?topicId=${topic.id}`} className="font-medium text-ink hover:text-brand-200">
                          {topic.name}
                        </Link>
                        <span className="text-xs text-ink-muted">{topic.correct}/{topic.total} · {topic.percent}%</span>
                      </div>
                      <ProgressBar value={topic.percent} tone={topic.percent >= 60 ? "green" : "brand"} />
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-4 text-sm text-ink-muted">Nenhum assunto crítico no momento. Continue praticando!</p>
              )}
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="p-5 sm:p-6">
              <h2 className="font-display text-lg font-semibold">Evolução recente</h2>
              {data.evolution.length ? (
                <div className="mt-5 flex h-40 items-end gap-3">
                  {data.evolution.map((month) => (
                    <div key={month.month} className="flex min-w-0 flex-1 flex-col items-center gap-2">
                      <div className="flex h-28 w-full items-end rounded-lg bg-white/[0.03]">
                        <div
                          className="w-full rounded-lg bg-brand-gradient transition-all"
                          style={{ height: `${Math.max(4, month.percent)}%` }}
                          title={`${month.correct}/${month.total} acertos`}
                        />
                      </div>
                      <span className="text-[10px] text-ink-faint">{monthLabel(month.month)}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-4 text-sm text-ink-muted">Sem histórico suficiente.</p>
              )}
            </Card>

            <Card className="p-5 sm:p-6">
              <h2 className="font-display text-lg font-semibold">Por dificuldade</h2>
              <div className="mt-4 space-y-4">
                {data.byDifficulty.map((bucket) => (
                  <div key={bucket.difficulty}>
                    <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                      <span className="font-medium text-ink">{difficultyLabels[bucket.difficulty] ?? bucket.difficulty}</span>
                      <span className="text-xs text-ink-muted">{bucket.correct}/{bucket.total} · {bucket.percent}%</span>
                    </div>
                    <ProgressBar value={bucket.percent} tone={bucket.percent >= 60 ? "green" : "brand"} />
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <Card className="p-5 sm:p-6">
            <h2 className="font-display text-lg font-semibold">Histórico recente</h2>
            <div className="mt-4 divide-y divide-surface-border">
              {data.history.map((attempt) => (
                <Link key={attempt.id} href={`/banco-questoes/${attempt.question.id}`} className="flex items-start gap-3 py-3 transition hover:bg-white/[0.02]">
                  <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${attempt.correct ? "bg-emerald-400" : "bg-red-400"}`} />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm text-ink">{attempt.question.statement}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-ink-faint">
                      {attempt.question.subject && <Badge tone="neutral">{attempt.question.subject.name}</Badge>}
                      {attempt.question.topic && <span>{attempt.question.topic.name}</span>}
                      <span>{new Date(attempt.createdAt).toLocaleDateString("pt-BR")}</span>
                      <span>· alternativa {attempt.selectedOption}</span>
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
