"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  FileUp,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
  CheckSquare,
  Square,
  XSquare,
} from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Input, ProgressBar, Select, Textarea } from "@/components/ui";
import { MathText } from "@/components/study-material/math-text";
import { apiFetch, getCookie } from "@/lib/client/api";
import type { AdminJob, AdminJobDetail, AdminQuestion, TaxonomyResponse } from "./types";
import { useQuestionSelection } from "@/lib/questions/selection-hook";

type Tab = "import" | "jobs" | "questions" | "duplicates";

type QuestionFilters = {
  q: string;
  status: string;
  needsReview: boolean;
  page: number;
};

const statusLabels: Record<string, string> = {
  draft: "Rascunho",
  review: "Revisão",
  approved: "Aprovada",
  rejected: "Rejeitada",
  queued: "Na fila",
  running: "Processando",
  completed: "Concluída",
  failed: "Falhou",
  cancelled: "Cancelada",
  pending: "Pendente",
  duplicate: "Duplicada",
};

const statusTones: Record<string, "brand" | "green" | "amber" | "red" | "neutral"> = {
  draft: "neutral",
  review: "amber",
  approved: "green",
  rejected: "red",
  queued: "neutral",
  running: "brand",
  completed: "green",
  failed: "red",
  cancelled: "neutral",
  pending: "neutral",
  duplicate: "amber",
};

function statusLabel(value: string) {
  return statusLabels[value] ?? value;
}

function statusTone(value: string) {
  return statusTones[value] ?? "neutral";
}

function dateLabel(value: string) {
  return new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

async function uploadExam(file: File, answerKey: File | null) {
  const form = new FormData();
  form.append("file", file);
  if (answerKey) form.append("gabarito", answerKey);
  const response = await fetch("/api/admin/questoes/importar", {
    method: "POST",
    headers: { "x-csrf-token": getCookie("lumina_csrf") ?? "" },
    body: form,
    credentials: "same-origin",
  });
  const data = (await response.json().catch(() => null)) as { job?: AdminJob; error?: string } | null;
  if (!response.ok) throw new Error(data?.error ?? "Não foi possível enviar a prova.");
  return data?.job ?? null;
}

function AlternativeEditor({
  alternatives,
  onChange,
}: {
  alternatives: Array<{ key: string; text: string }>;
  onChange: (next: Array<{ key: string; text: string }>) => void;
}) {
  return (
    <div className="space-y-2">
      {alternatives.map((alternative, index) => (
        <div key={alternative.key} className="flex items-start gap-2">
          <span className="mt-2 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-surface-border bg-white/5 text-xs font-bold text-ink-muted">
            {alternative.key}
          </span>
          <Textarea
            value={alternative.text}
            onChange={(event) => {
              const next = alternatives.slice();
              next[index] = { ...alternative, text: event.target.value };
              onChange(next);
            }}
            className="min-h-16"
            placeholder={`Texto da alternativa ${alternative.key}`}
          />
          {alternatives.length > 2 && (
            <button
              type="button"
              onClick={() => onChange(alternatives.filter((item) => item.key !== alternative.key))}
              className="mt-2 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-surface-border text-ink-faint hover:border-red-500/40 hover:text-red-300"
              aria-label={`Remover alternativa ${alternative.key}`}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      ))}
      {alternatives.length < 5 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            const key = String.fromCharCode(65 + alternatives.length);
            onChange([...alternatives, { key, text: "" }]);
          }}
        >
          Adicionar alternativa
        </Button>
      )}
    </div>
  );
}

function QuestionEditor({
  questionId,
  taxonomy,
  onClose,
  onSaved,
}: {
  questionId: string;
  taxonomy: TaxonomyResponse | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [question, setQuestion] = useState<AdminQuestion | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    statement: "",
    alternatives: [] as Array<{ key: string; text: string }>,
    correctOption: "",
    subjectId: "",
    topicId: "",
    difficulty: "medio",
    year: "",
    originalNumber: "",
    status: "review",
    resolution: "",
    needsReview: false,
    reviewReason: "",
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<{ question: AdminQuestion }>(`/api/admin/questoes/${questionId}`)
      .then(({ question: loaded }) => {
        if (!active) return;
        setQuestion(loaded);
        setForm({
          statement: loaded.statement,
          alternatives: loaded.alternatives,
          correctOption: loaded.correctOption ?? "",
          subjectId: loaded.subject?.id ?? "",
          topicId: loaded.topic?.id ?? "",
          difficulty: loaded.difficulty,
          year: loaded.year ? String(loaded.year) : "",
          originalNumber: loaded.originalNumber ? String(loaded.originalNumber) : "",
          status: loaded.status,
          resolution: loaded.resolution ?? "",
          needsReview: loaded.needsReview,
          reviewReason: loaded.reviewReason ?? "",
        });
      })
      .catch((requestError) => setError(requestError instanceof Error ? requestError.message : "Falha ao carregar questão."))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [questionId]);

  const subject = taxonomy?.subjects.find((item) => item.id === form.subjectId) ?? null;
  const topics = useMemo(
    () =>
      subject?.questionTopics.flatMap((topic) => [
        { id: topic.id, name: topic.name, depth: 0 },
        ...(topic.children ?? []).map((child) => ({ id: child.id, name: child.name, depth: 1 })),
      ]) ?? [],
    [subject],
  );

  const save = async (overrides: Partial<typeof form> = {}) => {
    setSaving(true);
    setError(null);
    const payload = { ...form, ...overrides };
    try {
      const alternatives = payload.alternatives.filter((alternative) => alternative.text.trim());
      await apiFetch(`/api/admin/questoes/${questionId}`, {
        method: "PATCH",
        body: JSON.stringify({
          statement: payload.statement,
          alternatives,
          correctOption: payload.correctOption || null,
          subjectId: payload.subjectId || null,
          topicId: payload.topicId || null,
          difficulty: payload.difficulty,
          year: payload.year ? Number(payload.year) : null,
          originalNumber: payload.originalNumber ? Number(payload.originalNumber) : null,
          status: payload.status,
          resolution: payload.resolution.trim() ? payload.resolution : null,
          needsReview: payload.needsReview,
          reviewReason: payload.reviewReason.trim() ? payload.reviewReason : null,
        }),
      });
      onSaved();
      onClose();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Não foi possível salvar a questão.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm("Excluir esta questão permanentemente? O histórico dos alunos também será removido.")) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/admin/questoes/${questionId}`, { method: "DELETE" });
      onSaved();
      onClose();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Não foi possível excluir a questão.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-3 backdrop-blur-sm sm:p-6">
      <div className="w-full max-w-3xl rounded-2xl border border-surface-border bg-surface-raised p-4 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="eyebrow">Editar questão</p>
            <h2 className="font-display text-xl font-bold">{question?.institution?.name ?? "Questão"} {question?.year ?? ""}</h2>
          </div>
          <button onClick={onClose} className="grid h-9 w-9 place-items-center rounded-xl border border-surface-border text-ink-muted hover:text-ink" aria-label="Fechar">
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading ? (
          <div className="mt-6 flex items-center gap-2 text-sm text-ink-muted"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</div>
        ) : (
          <div className="mt-5 space-y-4">
            {error && <Alert tone="error">{error}</Alert>}
            {form.needsReview && (
              <Alert tone="info">
                <span className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {form.reviewReason || "Questão marcada para revisão."}</span>
              </Alert>
            )}

            <label className="block text-sm">
              <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Enunciado</span>
              <Textarea value={form.statement} onChange={(event) => setForm((current) => ({ ...current, statement: event.target.value }))} className="min-h-32" />
            </label>

            <div>
              <p className="mb-1.5 text-xs font-semibold text-ink-muted">Alternativas</p>
              <AlternativeEditor
                alternatives={form.alternatives}
                onChange={(alternatives) => setForm((current) => ({ ...current, alternatives }))}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-sm">
                <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Gabarito</span>
                <Select value={form.correctOption} onChange={(event) => setForm((current) => ({ ...current, correctOption: event.target.value }))}>
                  <option value="">Sem gabarito</option>
                  {form.alternatives.map((alternative) => (
                    <option key={alternative.key} value={alternative.key}>{alternative.key}</option>
                  ))}
                </Select>
              </label>
              <label className="block text-sm">
                <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Dificuldade</span>
                <Select value={form.difficulty} onChange={(event) => setForm((current) => ({ ...current, difficulty: event.target.value }))}>
                  <option value="facil">Fácil</option>
                  <option value="medio">Médio</option>
                  <option value="dificil">Difícil</option>
                </Select>
              </label>
              <label className="block text-sm">
                <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Status</span>
                <Select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))}>
                  <option value="draft">Rascunho</option>
                  <option value="review">Revisão</option>
                  <option value="approved">Aprovada</option>
                  <option value="rejected">Rejeitada</option>
                </Select>
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Matéria</span>
                <Select
                  value={form.subjectId}
                  onChange={(event) => setForm((current) => ({ ...current, subjectId: event.target.value, topicId: "" }))}
                >
                  <option value="">Sem matéria</option>
                  {taxonomy?.subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </Select>
              </label>
              <label className="block text-sm">
                <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Assunto</span>
                <Select value={form.topicId} onChange={(event) => setForm((current) => ({ ...current, topicId: event.target.value }))} disabled={!subject}>
                  <option value="">Sem assunto</option>
                  {topics.map((topic) => (
                    <option key={topic.id} value={topic.id}>{topic.depth ? "— " : ""}{topic.name}</option>
                  ))}
                </Select>
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Ano</span>
                <Input value={form.year} onChange={(event) => setForm((current) => ({ ...current, year: event.target.value.replace(/\D/g, "").slice(0, 4) }))} inputMode="numeric" />
              </label>
              <label className="block text-sm">
                <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Número original</span>
                <Input value={form.originalNumber} onChange={(event) => setForm((current) => ({ ...current, originalNumber: event.target.value.replace(/\D/g, "").slice(0, 3) }))} inputMode="numeric" />
              </label>
            </div>

            <label className="block text-sm">
              <span className="mb-1.5 block text-xs font-semibold text-ink-muted">Resolução comentada</span>
              <Textarea value={form.resolution} onChange={(event) => setForm((current) => ({ ...current, resolution: event.target.value }))} className="min-h-24" />
            </label>

            <label className="flex items-start gap-2 text-sm text-ink-muted">
              <input
                type="checkbox"
                checked={form.needsReview}
                onChange={(event) => setForm((current) => ({ ...current, needsReview: event.target.checked }))}
                className="mt-1"
              />
              Manter sinalizada para revisão
            </label>

            {form.alternatives.length > 0 && (
              <div className="rounded-xl border border-surface-border bg-white/[0.02] p-4">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-ink-faint">Prévia</p>
                <div className="text-sm leading-relaxed text-ink"><MathText text={form.statement} /></div>
                {question?.assets
                  .filter((asset) => asset.mimeType?.startsWith("image/"))
                  .map((asset) => (
                    <figure key={asset.id} className="mt-3 space-y-1">
                      <img
                        src={`/api/questoes/assets/${asset.id}`}
                        alt={asset.caption ?? "Imagem da questão"}
                        className="max-h-[260px] w-auto max-w-full rounded-lg border border-surface-border bg-white/5 object-contain"
                        loading="lazy"
                        decoding="async"
                      />
                      <figcaption className="text-center text-[10px] text-ink-faint">
                        {asset.caption ?? "Imagem da questão"}
                      </figcaption>
                    </figure>
                  ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 border-t border-surface-border pt-4">
              <Button onClick={() => void save()} loading={saving}>
                <Check className="h-4 w-4" /> Salvar
              </Button>
              <Button
                variant="subtle"
                onClick={() => void save({ status: "approved", needsReview: false, reviewReason: "" })}
                disabled={saving}
              >
                Aprovar e publicar
              </Button>
              <Button variant="danger" onClick={() => void remove()} disabled={saving} className="ml-auto">
                <Trash2 className="h-4 w-4" /> Excluir
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function AdminQuestionBank() {
  const [tab, setTab] = useState<Tab>("import");
  const [taxonomy, setTaxonomy] = useState<TaxonomyResponse | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [answerKey, setAnswerKey] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const [jobs, setJobs] = useState<AdminJob[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobDetail, setJobDetail] = useState<AdminJobDetail | null>(null);

  const [duplicates, setDuplicates] = useState<Array<{ id: string; number: number | null; createdAt: string; job: { id: string; fileName: string }; question: { id: string; statement: string; status: string } | null }>>([]);

  const [questions, setQuestions] = useState<AdminQuestion[]>([]);
  const [questionsLoading, setQuestionsLoading] = useState(false);
  const [questionsTotal, setQuestionsTotal] = useState(0);
  const [filters, setFilters] = useState<QuestionFilters>({ q: "", status: "", needsReview: false, page: 1 });

  const { selectedIds, hasSelection, isSelecting, mode: selectMode, selectQuestion, deselectAll, toggleMode, selectAll, setPageIds } = useQuestionSelection({
    mode: "none",
  });

  const [batchLoading, setBatchLoading] = useState(false);
  const [batchApproved, setBatchApproved] = useState<number>(0);
  const [editorId, setEditorId] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<TaxonomyResponse>("/api/admin/questoes/taxonomia").then(setTaxonomy).catch(() => undefined);
  }, []);

  const loadJobs = useCallback(async () => {
    setJobsLoading(true);
    try {
      const response = await apiFetch<{ jobs: AdminJob[] }>("/api/admin/questoes/jobs");
      setJobs(response.jobs);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Falha ao carregar importações.");
    } finally {
      setJobsLoading(false);
    }
  }, []);

  const loadQuestions = useCallback(async () => {
    setQuestionsLoading(true);
    try {
      const params = new URLSearchParams({ page: String(filters.page), pageSize: "20" });
      if (filters.q.trim()) params.set("q", filters.q.trim());
      if (filters.status) params.set("status", filters.status);
      if (filters.needsReview) params.set("needsReview", "1");
      const response = await apiFetch<{ total: number; questions: AdminQuestion[] }>(`/api/admin/questoes?${params.toString()}`);
      setQuestions(response.questions);
      setQuestionsTotal(response.total);
      // Atualiza os IDs da página, para que "Selecionar tudo" funcione entre páginas.
      setPageIds(response.questions.map((question) => question.id));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Falha ao carregar questões.");
    } finally {
      setQuestionsLoading(false);
    }
  }, [filters, setPageIds]);

  useEffect(() => {
    if (tab === "jobs" || tab === "import") void loadJobs();
    if (tab === "questions") void loadQuestions();
    if (tab === "duplicates") {
      apiFetch<{ items: typeof duplicates }>("/api/admin/questoes/duplicadas")
        .then((response) => setDuplicates(response.items))
        .catch((requestError) => setError(requestError instanceof Error ? requestError.message : "Falha ao carregar duplicatas."));
    }
  }, [tab, loadJobs, loadQuestions]);

  useEffect(() => {
    if (tab !== "jobs") return;
    const active = jobs.some((job) => job.status === "queued" || job.status === "running");
    if (!active) return;
    const timer = setInterval(() => void loadJobs(), 2500);
    return () => clearInterval(timer);
  }, [jobs, tab, loadJobs]);

  const openJob = async (jobId: string) => {
    try {
      const response = await apiFetch<{ job: AdminJobDetail }>(`/api/admin/questoes/jobs/${jobId}`);
      setJobDetail(response.job);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Falha ao abrir importação.");
    }
  };

  const submitImport = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) return;
    setUploading(true);
    setError(null);
    setMessage(null);
    try {
      const job = await uploadExam(file, answerKey);
      setMessage(`Prova enviada${job ? ` (${job.fileName})` : ""}. A extração roda em segundo plano.`);
      setFile(null);
      setAnswerKey(null);
      setTab("jobs");
      await loadJobs();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Falha no envio.");
    } finally {
      setUploading(false);
    }
  };

  const cancelJob = async (jobId: string) => {
    try {
      await apiFetch(`/api/admin/questoes/jobs/${jobId}/cancelar`, { method: "POST" });
      await loadJobs();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Falha ao cancelar.");
    }
  };

  const retryJob = async (jobId: string) => {
    try {
      await apiFetch(`/api/admin/questoes/jobs/${jobId}/retry`, { method: "POST" });
      await loadJobs();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Falha ao repetir.");
    }
  };

  const batchApprove = async () => {
    if (!hasSelection) return;
    setBatchLoading(true);
    setError(null);
    try {
      const response = await apiFetch<{ approvedCount: number; skipped: Array<{ id: string; reason: string }>; notFound: string[] }>(
        "/api/admin/questoes/batch-approve",
        {
          method: "POST",
          body: JSON.stringify({ questionIds: Array.from(selectedIds) }),
        },
      );
      setBatchApproved(response.approvedCount);
      if (response.skipped.length) {
        const motivos = response.skipped.map((item) => `${item.id}: ${item.reason}`).join("; ");
        setError(`Aprovadas ${response.approvedCount}. Puladas: ${motivos}`);
      } else if (response.notFound.length) {
        setError(`Aprovadas ${response.approvedCount}. Não encontradas: ${response.notFound.join(", ")}.`);
      } else {
        setMessage(`Aprovadas ${response.approvedCount} questão(s) com sucesso.`);
      }
      await loadQuestions();
      toggleMode(undefined);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Falha ao aprovar seleção.");
    } finally {
      setBatchLoading(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(questionsTotal / 20));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow mb-2">Banco de questões</p>
          <h1 className="font-display text-2xl font-bold">Importação e curadoria</h1>
          <p className="mt-1 text-sm text-ink-muted">Extraia provas oficiais, revise e aprove antes de publicar para os alunos.</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => { void loadJobs(); void loadQuestions(); }}>
          <RefreshCw className="h-4 w-4" /> Atualizar
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        {([
          ["import", "Importar prova", FileUp],
          ["jobs", "Fila de importação", RefreshCw],
          ["questions", "Questões cadastradas", Database],
          ["duplicates", "Duplicadas", AlertTriangle],
        ] as const).map(([value, label, Icon]) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition ${
              tab === value ? "border-brand-500/40 bg-brand-500/10 text-brand-200" : "border-surface-border bg-surface/60 text-ink-muted hover:text-ink"
            }`}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>

      {error && <Alert tone="error">{error}</Alert>}
      {message && <Alert tone="success">{message}</Alert>}

      {tab === "import" && (
        <Card className="p-5 sm:p-6">
          <form onSubmit={(event) => void submitImport(event)} className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-ink" htmlFor="exam-file">Prova em PDF</label>
              <p className="mt-1 text-xs text-ink-muted">PDF digital ou digitalizado (até 60 MB). A extração não bloqueia a plataforma.</p>
              <Input
                id="exam-file"
                type="file"
                accept="application/pdf"
                className="mt-3 cursor-pointer file:mr-3 file:rounded-lg file:border-0 file:bg-brand-500/15 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand-200"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-ink" htmlFor="answer-key">Gabarito separado (opcional)</label>
              <p className="mt-1 text-xs text-ink-muted">Se o gabarito estiver em outro PDF, envie aqui. Sem gabarito seguro a questão fica em revisão.</p>
              <Input
                id="answer-key"
                type="file"
                accept="application/pdf"
                className="mt-3 cursor-pointer file:mr-3 file:rounded-lg file:border-0 file:bg-white/5 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-ink-muted"
                onChange={(event) => setAnswerKey(event.target.files?.[0] ?? null)}
              />
            </div>

            <div className="rounded-xl border border-brand-500/20 bg-brand-500/[0.06] p-4 text-xs leading-relaxed text-ink-muted">
              O sistema identifica instituição, ano, questões, alternativas, imagens, gráficos, fórmulas e gabarito.
              Quando algo não é extraído com segurança, a questão é marcada para revisão — nada é inventado.
            </div>

            <Button type="submit" loading={uploading} disabled={!file}>
              <FileUp className="h-4 w-4" /> Enviar e extrair
            </Button>
          </form>
        </Card>
      )}

      {tab === "jobs" && (
        <div className="space-y-3">
          {jobsLoading && !jobs.length ? (
            <div className="card h-24 animate-pulse bg-white/[0.03]" />
          ) : jobs.length ? (
            jobs.map((job) => {
              const active = job.status === "queued" || job.status === "running";
              const progress = job.total ? Math.round((job.processed / job.total) * 100) : 0;
              return (
                <Card key={job.id} className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-ink">{job.fileName}</p>
                        <Badge tone={statusTone(job.status)}>{statusLabel(job.status)}</Badge>
                        {job.institution && <Badge tone="neutral">{job.institution.name}</Badge>}
                        {job.exam?.year && <Badge tone="neutral">{job.exam.year}</Badge>}
                      </div>
                      <p className="mt-1 text-[11px] text-ink-faint">{dateLabel(job.createdAt)} · fase {job.phase}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="ghost" size="sm" onClick={() => void openJob(job.id)}>Ver questões</Button>
                      {active ? (
                        <Button variant="danger" size="sm" onClick={() => void cancelJob(job.id)}>Cancelar</Button>
                      ) : (
                        <Button variant="ghost" size="sm" onClick={() => void retryJob(job.id)}><RefreshCw className="h-3.5 w-3.5" /> Repetir</Button>
                      )}
                    </div>
                  </div>

                  <div className="mt-4">
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
                      <span>
                        {job.status === "failed"
                          ? "Falhou"
                          : job.status === "cancelled"
                            ? "Cancelada"
                            : job.status === "completed"
                              ? "Concluída"
                              : job.currentItem || (job.status === "queued" ? "Aguardando início…" : "Processando…")}
                      </span>
                      <span>
                        {job.total > 0 ? `${job.processed}/${job.total}` : job.status === "running" ? "contando questões…" : "sem total"}
                        {" · "}{job.duplicates} duplicada(s) · {job.failed} falha(s)
                      </span>
                    </div>
                    <ProgressBar
                      value={job.total > 0 ? progress : job.status === "completed" ? 100 : job.status === "failed" || job.status === "cancelled" ? 100 : 0}
                      tone={job.status === "failed" || job.status === "cancelled" ? "brand" : job.status === "completed" ? "green" : "brand"}
                    />
                    <p className="mt-1.5 text-[10px] text-ink-faint">
                      {job.status === "queued" && "Na fila. O processamento começa em segundo plano."}
                      {job.status === "running" && "Em andamento. Você pode sair desta tela; a fila continua."}
                      {job.status === "completed" && "Importação concluída. Revise as questões antes de publicar."}
                      {job.status === "failed" && "A importação parou. Veja o motivo abaixo e use Repetir após corrigir o arquivo."}
                      {job.status === "cancelled" && "Importação cancelada. Use Repetir para tentar de novo."}
                    </p>
                  </div>
                  {job.error && <p className="mt-3 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-200">{job.error}</p>}

                  {jobDetail?.id === job.id && (
                    <div className="mt-4 space-y-2 rounded-xl border border-surface-border bg-black/20 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-ink">Questões da importação</p>
                        <button onClick={() => setJobDetail(null)} className="text-xs text-ink-faint hover:text-ink">Fechar</button>
                      </div>
                      {jobDetail.items.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => item.question && setEditorId(item.question.id)}
                          disabled={!item.question}
                          className="flex w-full items-start gap-2 rounded-lg border border-surface-border/60 px-3 py-2 text-left text-xs transition enabled:hover:border-brand-500/30 enabled:hover:bg-white/[0.03] disabled:opacity-60"
                        >
                          <Badge tone={statusTone(item.status)}>{statusLabel(item.status)}</Badge>
                          <span className="min-w-0 flex-1 truncate text-ink-muted">
                            {item.question?.statement ?? item.error ?? `Questão ${item.number ?? "?"}`}
                          </span>
                          {item.needsReview && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />}
                        </button>
                      ))}
                    </div>
                  )}
                </Card>
              );
            })
          ) : (
            <EmptyState icon={<FileUp className="h-7 w-7" />} title="Nenhuma importação ainda" description="Envie uma prova na aba Importar para acompanhar o processamento aqui." />
          )}
        </div>
      )}

      {tab === "questions" && (
        <div className="space-y-4">
          <Card className="p-4">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px_auto]">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
                <Input
                  value={filters.q}
                  onChange={(event) => setFilters((current) => ({ ...current, q: event.target.value, page: 1 }))}
                  placeholder="Buscar no enunciado…"
                  className="pl-10"
                />
              </div>
              <Select value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value, page: 1 }))}>
                <option value="">Todos os status</option>
                <option value="draft">Rascunho</option>
                <option value="review">Revisão</option>
                <option value="approved">Aprovada</option>
                <option value="rejected">Rejeitada</option>
              </Select>
              <label className="flex items-center gap-2 text-xs text-ink-muted">
                <input
                  type="checkbox"
                  checked={filters.needsReview}
                  onChange={(event) => setFilters((current) => ({ ...current, needsReview: event.target.checked, page: 1 }))}
                />
                Só pendentes de revisão
              </label>
            </div>
          </Card>

          {/* Toolbar de seleção múltipla */}
          {isSelecting && (
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <Button size="sm" onClick={() => toggleMode(undefined)}>
                <CheckSquare className="h-3.5 w-3.5 mr-1" /> Selecionados: {selectedIds.size}
              </Button>
              <Button
                size="sm"
                onClick={() => void batchApprove()}
                disabled={batchLoading}
                className="flex items-center gap-1 border-brand-500 bg-brand-500 text-ink"
              >
                <Check className="h-3.5 w-3.5" /> Aprovar selecionadas ({selectedIds.size})
              </Button>
              <Button size="sm" onClick={() => toggleMode(undefined)}>
                <XSquare className="h-3.5 w-3.5 mr-1" /> Cancelar
              </Button>
            </div>
          )}

          {/* Botão "Selecionar" para entrar no modo de seleção */}
          {!isSelecting && (
            <div className="flex items-center gap-1">
              <Button size="sm" onClick={() => toggleMode("multiple")} className="flex items-center gap-1">
                <CheckSquare className="h-3.5 w-3.5" /> Selecionar
              </Button>
              <Button size="sm" onClick={() => selectAll()} disabled={questions.length === 0} title="Selecionar todas da página">
                <Select className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}

          {questionsLoading ? (
            <div className="card h-24 animate-pulse bg-white/[0.03]" />
          ) : questions.length ? (
            <div className="space-y-3">
              {questions.map((question) => (
                <Card
                  key={question.id}
                  className="p-4 sm:p-5"
                  style={{ borderLeft: hasSelection && selectedIds.has(question.id) ? "4px solid var(--brand)" : "none" }}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={statusTone(question.status)}>{statusLabel(question.status)}</Badge>
                    {question.institution && <Badge tone="neutral">{question.institution.name}</Badge>}
                    {question.year && <Badge tone="neutral">{question.year}</Badge>}
                    {question.subject && <Badge tone="aqua">{question.subject.name}</Badge>}
                    {question.topic && <Badge tone="neutral">{question.topic.name}</Badge>}
                    {question.needsReview && <Badge tone="amber"><AlertTriangle className="h-3 w-3" /> Revisar</Badge>}
                    {/* Checkbox de seleção múltipla no admin */}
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
                  <div className="mt-3 line-clamp-3 text-sm leading-relaxed text-ink"><MathText text={question.statement} /></div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-ink-faint">
                    <span>Questão {question.originalNumber ?? "—"}</span>
                    <span>· {question.alternatives.length} alternativa(s)</span>
                    <span>· {question._count?.assets ?? question.assets?.length ?? 0} asset(s)</span>
                    {question.reviewReason && <span className="truncate">· {question.reviewReason}</span>}
                    <div className="ml-auto flex gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setEditorId(question.id)}><Pencil className="h-3.5 w-3.5" /> Editar</Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          ) : (
            <EmptyState icon={<Database className="h-7 w-7" />} title="Nenhuma questão encontrada" description="Ajuste os filtros ou importe uma prova." />
          )}

          {questionsTotal > 20 && (
            <div className="flex items-center justify-between">
              <Button variant="ghost" size="sm" onClick={() => setFilters((current) => ({ ...current, page: Math.max(1, current.page - 1) }))} disabled={filters.page <= 1}>
                <ChevronLeft className="h-4 w-4" /> Anterior
              </Button>
              <span className="text-xs text-ink-muted">{filters.page} / {totalPages}</span>
              <Button variant="ghost" size="sm" onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))} disabled={filters.page >= totalPages}>
                Próxima <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      )}

      {tab === "duplicates" && (
        <div className="space-y-3">
          {duplicates.length ? (
            duplicates.map((item) => (
              <Card key={item.id} className="p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="amber">Duplicada</Badge>
                  <span className="text-xs text-ink-faint">{item.job.fileName} · questão {item.number ?? "?"}</span>
                  <span className="text-xs text-ink-faint">· {dateLabel(item.createdAt)}</span>
                </div>
                {item.question && (
                  <button
                    type="button"
                    onClick={() => setEditorId(item.question!.id)}
                    className="mt-2 block line-clamp-2 text-left text-sm text-ink-muted hover:text-ink"
                  >
                    {item.question.statement}
                  </button>
                )}
              </Card>
            ))
          ) : (
            <EmptyState icon={<Check className="h-7 w-7" />} title="Nenhuma duplicata registrada" description="Questões repetidas são detectadas pelo hash de enunciado + alternativas." />
          )}
        </div>
      )}

      {editorId && (
        <QuestionEditor
          questionId={editorId}
          taxonomy={taxonomy}
          onClose={() => setEditorId(null)}
          onSaved={() => { void loadQuestions(); void loadJobs(); }}
        />
      )}
    </div>
  );
}
