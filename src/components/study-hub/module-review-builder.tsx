"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Layers,
  Loader2,
  ShieldCheck,
  Sparkles,
  Target,
  TriangleAlert,
} from "lucide-react";
import { Alert, Badge, Button, Card, ProgressBar, Select } from "@/components/ui";
import { ApiRequestError, apiFetch } from "@/lib/client/api";
import type { ModuleCard } from "@/lib/study-hub/types";

type Availability = {
  moduleId: string;
  moduleName: string;
  subjectId: string;
  subjectName: string;
  total: number;
  byDifficulty: { medio: number; dificil: number };
  byTopic: Array<{ topicId: string | null; topic: string; count: number }>;
};

const COUNT_OPTIONS = [5, 10, 15, 20];

export function ModuleReviewBuilder({
  modules,
  subjects,
  enabled,
}: {
  modules: ModuleCard[];
  subjects: Array<{ id: string; name: string }>;
  enabled: boolean;
}) {
  const router = useRouter();
  const [subjectId, setSubjectId] = useState(subjects[0]?.id ?? "");
  const [moduleId, setModuleId] = useState("");
  const [count, setCount] = useState(10);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [building, setBuilding] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const subjectModules = useMemo(
    () => modules.filter((module) => module.subject.id === subjectId),
    [modules, subjectId],
  );

  useEffect(() => {
    if (!moduleId) {
      setAvailability(null);
      return;
    }
    let cancelled = false;
    setLoadingAvailability(true);
    setError("");
    apiFetch<{ availability: Availability }>(`/api/questoes/fechamento?moduleId=${encodeURIComponent(moduleId)}`)
      .then((result) => {
        if (!cancelled) setAvailability(result.availability);
      })
      .catch((requestError) => {
        if (!cancelled) {
          setAvailability(null);
          setError(requestError instanceof ApiRequestError ? requestError.message : "Não foi possível consultar o banco de questões.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingAvailability(false);
      });
    return () => {
      cancelled = true;
    };
  }, [moduleId]);

  const selectedModule = subjectModules.find((module) => module.id === moduleId) ?? null;
  const missing = availability ? Math.max(0, count - availability.total) : 0;
  const enough = Boolean(availability && availability.total >= count);
  const canBuild = Boolean(moduleId && availability && enough && !building && !loadingAvailability);

  const startReview = async () => {
    if (!canBuild || !moduleId) return;
    setBuilding(true);
    setError("");
    setNotice("");
    try {
      const result = await apiFetch<{ activity: { id: string } }>("/api/questoes/fechamento", {
        method: "POST",
        body: JSON.stringify({ moduleId, count }),
      });
      router.push(`/estudos/atividades/${result.activity.id}`);
    } catch (requestError) {
      setError(requestError instanceof ApiRequestError ? requestError.message : "Não foi possível montar o fechamento agora.");
    } finally {
      setBuilding(false);
    }
  };

  const generateMore = async () => {
    if (!moduleId || !availability || !enabled || missing <= 0) return;
    setGenerating(true);
    setError("");
    setNotice("");
    try {
      const amount = Math.min(10, Math.max(1, missing));
      const result = await apiFetch<{ availability: Availability; generated: { created: number } }>(
        "/api/questoes/fechamento/completar",
        { method: "POST", body: JSON.stringify({ moduleId, count: amount }) },
      );
      setAvailability(result.availability);
      setNotice(
        result.generated.created > 0
          ? `${result.generated.created} nova(s) questão(ões) foram validadas e adicionadas ao banco.`
          : "A IA não gerou questões novas válidas desta vez. Tente novamente mais tarde.",
      );
    } catch (requestError) {
      setError(requestError instanceof ApiRequestError ? requestError.message : "Não foi possível gerar questões novas agora.");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" /> Avaliação inteligente
          </p>
          <h2 className="section-title mt-1">Fechamento de módulo</h2>
          <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-ink-muted">
            A Luminn seleciona no banco as melhores questões de nível médio e difícil das aulas que você já concluiu,
            equilibrando assuntos, qualidade e diversidade. O gabarito só aparece ao finalizar.
          </p>
        </div>
        <Badge tone="brand">
          <Layers className="h-3 w-3" /> Usa o banco da Luminn
        </Badge>
      </div>

      <Card className="overflow-hidden p-0">
        <div className="border-b border-surface-border bg-gradient-to-r from-aqua-500/10 via-brand-500/[0.06] to-transparent px-5 py-4">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Target className="h-4 w-4 text-aqua-300" /> Monte sua revisão em três passos
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
            Matéria → módulo → quantidade. A seleção acontece localmente, sem gastar chamadas de IA.
          </p>
        </div>

        <div className="space-y-4 p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-sm">
              <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Matéria</span>
              <Select
                value={subjectId}
                onChange={(event) => {
                  setSubjectId(event.target.value);
                  setModuleId("");
                  setAvailability(null);
                  setNotice("");
                }}
                disabled={building || generating}
                aria-label="Matéria do fechamento"
              >
                {subjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                  </option>
                ))}
              </Select>
            </label>

            <label className="block text-sm">
              <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Módulo</span>
              <Select
                value={moduleId}
                onChange={(event) => {
                  setModuleId(event.target.value);
                  setNotice("");
                }}
                disabled={building || generating || subjectModules.length === 0}
                aria-label="Módulo do fechamento"
              >
                <option value="">Selecione um módulo</option>
                {subjectModules.map((module) => (
                  <option key={module.id} value={module.id}>
                    {module.name}
                  </option>
                ))}
              </Select>
            </label>

            <label className="block text-sm">
              <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Quantidade</span>
              <Select
                value={count}
                onChange={(event) => setCount(Number(event.target.value))}
                disabled={building || generating}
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

          {loadingAvailability && (
            <div className="flex items-center gap-2 text-[11px] text-ink-faint">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Consultando o banco de questões…
            </div>
          )}

          {availability && !loadingAvailability && (
            <div className="rounded-2xl border border-surface-border bg-white/[0.02] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full" style={{ background: selectedModule?.accent ?? "#8b70ff" }} />
                  <p className="text-sm font-semibold">{availability.moduleName}</p>
                  <Badge tone={enough ? "green" : "amber"}>
                    {availability.total} disponível(is)
                  </Badge>
                </div>
                <p className="text-[11px] text-ink-faint">
                  {availability.byDifficulty.medio} média(s) · {availability.byDifficulty.dificil} difícil(eis)
                </p>
              </div>

              <div className="mt-3 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] text-ink-faint">
                  <span>Você pediu {count} questões</span>
                  <span>{Math.min(availability.total, count)}/{count}</span>
                </div>
                <ProgressBar
                  value={Math.min(100, Math.round((availability.total / Math.max(1, count)) * 100))}
                  tone={enough ? "green" : "brand"}
                />
              </div>

              {availability.byTopic.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {availability.byTopic.slice(0, 12).map((topic) => (
                    <span
                      key={`${topic.topicId ?? topic.topic}`}
                      className="rounded-full border border-surface-border bg-white/5 px-2 py-0.5 text-[10px] text-ink-muted"
                    >
                      {topic.topic} · {topic.count}
                    </span>
                  ))}
                </div>
              )}

              {!enough && (
                <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                  <p className="flex items-center gap-1.5 font-semibold">
                    <TriangleAlert className="h-3.5 w-3.5" /> Faltam {missing} questão(ões)
                  </p>
                  <p className="mt-0.5 text-amber-100/80">
                    Não vamos completar com questões fáceis nem repetir as existentes. Você pode gerar novas questões
                    para os assuntos com pouca cobertura.
                  </p>
                </div>
              )}
            </div>
          )}

          {error && <Alert tone="error">{error}</Alert>}
          {notice && (
            <Alert tone="success">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5" /> {notice}
              </span>
            </Alert>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={() => void startReview()} loading={building} disabled={!canBuild}>
              <ShieldCheck className="h-4 w-4" /> Iniciar fechamento de módulo
            </Button>

            {enabled && availability && !enough && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => void generateMore()}
                loading={generating}
                disabled={generating || !moduleId}
              >
                <Sparkles className="h-4 w-4" /> Gerar {Math.min(10, Math.max(1, missing))} questão(ões)
              </Button>
            )}

            {!moduleId && <span className="text-[11px] text-ink-faint">Selecione um módulo para ver a disponibilidade.</span>}
            {moduleId && !enabled && !enough && (
              <span className="text-[11px] text-ink-faint">A geração por IA está desativada no momento.</span>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-surface-border pt-3 text-[11px] text-ink-faint">
            <span>As questões são compartilhadas; seu desempenho fica no seu histórico.</span>
            <Link href="/estudos/atividades" className="inline-flex items-center gap-1 font-semibold text-brand-300 hover:underline">
              Ver atividades <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        </div>
      </Card>
    </section>
  );
}
