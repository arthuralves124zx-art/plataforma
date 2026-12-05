"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, RefreshCw, Sparkles, TriangleAlert } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { Badge } from "@/components/ui";

type Generation = {
  status: string;
  questionCount: number;
  provider: string | null;
  model: string | null;
  lastError: string | null;
  completedAt: string | null;
  updatedAt: string;
};

/**
 * Indicador da geração automática de questões da aula. A consulta é leve e só
 * continua enquanto a geração está pendente/em andamento.
 */
export function LessonQuestionStatus({ lessonId }: { lessonId: string }) {
  const [generation, setGeneration] = useState<Generation | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState("");
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = async () => {
      try {
        const data = await apiFetch<{ generation: Generation | null }>(
          `/api/questoes/aulas/${lessonId}/status`,
        );
        if (cancelled) return;
        setGeneration(data.generation);

        const status = data.generation?.status;
        const inProgress = !data.generation || status === "pending" || status === "generating";
        if (inProgress) {
          timer = setTimeout(load, status ? 4_000 : 10_000);
        }
      } catch {
        if (!cancelled) timer = setTimeout(load, 15_000);
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [lessonId, retryTick]);

  async function retryGeneration() {
    if (retrying) return;
    setRetrying(true);
    setRetryError("");
    try {
      await apiFetch(`/api/questoes/aulas/${lessonId}/status`, { method: "POST" });
      setGeneration((current) =>
        current ? { ...current, status: "pending", lastError: null } : current,
      );
      setRetryTick((tick) => tick + 1);
    } catch (error) {
      setRetryError(error instanceof Error ? error.message : "Não foi possível tentar novamente.");
    } finally {
      setRetrying(false);
    }
  }

  if (!generation) return null;

  if (generation.status === "pending" || generation.status === "generating") {
    return (
      <Badge tone="aqua" className="gap-1.5">
        <Loader2 className="h-3 w-3 animate-spin" />
        Gerando questões desta aula…
      </Badge>
    );
  }

  if (generation.status === "completed" || generation.status === "partial") {
    if (generation.questionCount <= 0) {
      return (
        <Badge tone="neutral" className="gap-1.5">
          <Sparkles className="h-3 w-3" /> Nenhuma questão nova nesta aula
        </Badge>
      );
    }
    return (
      <Badge tone="green" className="gap-1.5">
        <CheckCircle2 className="h-3 w-3" />
        {generation.questionCount} questão(ões) adicionada(s) ao banco
      </Badge>
    );
  }

  if (generation.status === "failed") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="amber" className="gap-1.5">
          <TriangleAlert className="h-3 w-3" /> Questões desta aula ficaram pendentes
        </Badge>
        <button
          type="button"
          onClick={() => void retryGeneration()}
          disabled={retrying}
          className="inline-flex items-center gap-1 rounded-md border border-amber-400/40 px-2 py-1 text-xs font-medium text-amber-700 transition hover:bg-amber-400/10 disabled:opacity-50 dark:text-amber-200"
        >
          {retrying ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
          {retrying ? "Reenviando…" : "Tentar novamente"}
        </button>
        {retryError ? <span className="text-xs text-red-600 dark:text-red-300">{retryError}</span> : null}
      </div>
    );
  }

  return null;
}
