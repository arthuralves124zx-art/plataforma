import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, ChevronDown, Circle, Clock3, CornerDownRight, Download, FileText, Play } from "lucide-react";
import { currentUser } from "@/lib/auth";
import { getModuleWithLessons } from "@/lib/queries";
import { Badge, Card, ProgressBar, SectionHeading } from "@/components/ui";
import { formatBytes, formatTime } from "@/lib/client/api";
import { displayPdfTitle, PDF_CATEGORY_LABELS } from "@/lib/pdf-catalog";

type RowLesson = {
  id: string;
  title: string;
  description: string;
  durationSec: number | null;
  sizeBytes: number | null;
  importStatus: string;
  driveFileId: string | null;
  storageBackend: string;
  progress: { positionSec: number; percent: number; completed: boolean } | null;
};

type MaterialFile = {
  id: string;
  title: string;
  label: string;
  fileName: string;
  sizeBytes: number | null;
  importStatus: string;
  driveFileId: string | null;
  storageBackend: string;
};

function LessonRow({ lesson, number, compact = false }: { lesson: RowLesson; number: string; compact?: boolean }) {
  const progress = lesson.progress;
  const unavailable = lesson.importStatus !== "ready" || (!lesson.driveFileId && lesson.storageBackend === "drive");
  return (
    <Link
      href={unavailable ? "#" : `/assistir/${lesson.id}`}
      className={`group flex items-center gap-4 transition ${compact ? "px-4 py-3 pl-9 sm:pl-12" : "px-4 py-4 sm:px-5"} ${unavailable ? "cursor-not-allowed opacity-55" : "hover:bg-white/[0.035]"}`}
    >
      <span className={`grid shrink-0 place-items-center rounded-xl border border-surface-border bg-canvas/60 font-bold text-ink-muted ${compact ? "h-8 w-8 text-ink-faint" : "h-10 w-10 text-xs"}`}>
        {progress?.completed ? (
          <CheckCircle2 className={compact ? "h-4 w-4 text-emerald-400" : "h-5 w-5 text-emerald-400"} />
        ) : compact ? (
          <CornerDownRight className="h-4 w-4" />
        ) : (
          number
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className={`truncate font-semibold ${compact ? "text-[13px]" : "text-sm sm:text-base"}`}>{lesson.title}</h3>
          {compact && <Badge tone="neutral">Exemplo</Badge>}
          {progress?.completed && <Badge tone="green">Concluída</Badge>}
          {unavailable && <Badge tone="amber">Importação pendente</Badge>}
        </div>
        {lesson.description && <p className="mt-1 line-clamp-1 text-xs text-ink-muted">{lesson.description}</p>}
        <div className="mt-2 flex items-center gap-3 text-[11px] text-ink-faint">
          <span className="flex items-center gap-1"><Clock3 className="h-3 w-3" /> {formatTime(lesson.durationSec)}</span>
          {lesson.sizeBytes && <span>{formatBytes(lesson.sizeBytes)}</span>}
          {progress && !progress.completed && progress.percent > 0 && <span className="text-brand-300">{Math.round(progress.percent)}% assistido</span>}
        </div>
        {progress && !progress.completed && progress.percent > 0 && <ProgressBar value={progress.percent} className="mt-2 max-w-xs" />}
      </div>
      <span className={`grid shrink-0 place-items-center rounded-full border border-white/10 bg-white/5 transition group-hover:border-brand-400/50 group-hover:bg-brand-500/15 ${compact ? "h-8 w-8" : "h-10 w-10"}`}>
        {progress?.completed ? <CheckCircle2 className="h-4 w-4 text-emerald-300" /> : <Play className={compact ? "h-3 w-3 fill-current" : "h-3.5 w-3.5 fill-current"} />}
      </span>
    </Link>
  );
}

export default async function ModulePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = (await currentUser())!;
  const module = await getModuleWithLessons(id, user.id).catch(() => null);
  if (!module) notFound();

  const fileGroups: { key: "material" | "exercises" | "deepening"; label: string; items: MaterialFile[] }[] = [
    { key: "material" as const, label: PDF_CATEGORY_LABELS.material, items: module.materialFiles },
    { key: "exercises" as const, label: PDF_CATEGORY_LABELS.exercises, items: module.exerciseFiles },
    { key: "deepening" as const, label: PDF_CATEGORY_LABELS.deepening, items: module.deepeningFiles },
  ].filter((group) => group.items.length > 0);

  return (
    <div className="space-y-8">
      <Link href={`/materias/${module.subject.slug}`} className="inline-flex items-center gap-2 text-sm text-ink-muted transition hover:text-ink"><ArrowLeft className="h-4 w-4" /> {module.subject.name}</Link>

      <header className="relative overflow-hidden rounded-3xl border border-surface-border bg-surface/60 p-7 sm:p-9">
        <div className="absolute -right-16 -top-20 h-64 w-64 rounded-full opacity-10 blur-3xl" style={{ background: module.accent }} />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="eyebrow mb-2">{module.subject.name} · Módulo</p>
            <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">{module.name}</h1>
            <p className="mt-3 max-w-2xl text-sm text-ink-muted">{module.description}</p>
          </div>
          <div className="w-full max-w-xs rounded-2xl border border-white/8 bg-black/20 p-4">
            <div className="mb-2 flex items-center justify-between text-xs"><span className="text-ink-muted">Progresso do módulo</span><span className="font-bold text-brand-200">{module.stats.percent}%</span></div>
            <ProgressBar value={module.stats.percent} tone={module.stats.percent === 100 ? "green" : "brand"} />
            <p className="mt-2 text-[11px] text-ink-faint">{module.stats.completed} de {module.stats.total} aulas concluídas · {module.stats.examples} exemplos</p>
          </div>
        </div>
      </header>

      {fileGroups.length > 0 && (
        <section>
          <SectionHeading eyebrow="Materiais" title="Materiais do módulo" description="PDFs de apoio separados por tipo. Clique em um arquivo para abrir ou baixar." />
          <Card className="overflow-hidden">
            {fileGroups.map((group) => (
              <details key={group.key} open className="group border-b border-surface-border last:border-b-0">
                <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-4 transition hover:bg-white/[0.035] [&::-webkit-details-marker]:hidden sm:px-5">
                  <FileText className="h-5 w-5 shrink-0 text-brand-300" />
                  <span className="font-semibold">{group.label}</span>
                  <Badge tone="neutral">{group.items.length}</Badge>
                  <ChevronDown className="ml-auto h-4 w-4 shrink-0 text-ink-muted transition group-open:rotate-180" />
                </summary>
                <div className="border-t border-surface-border/60 bg-white/[0.015]">
                  {group.items.map((file) => {
                    const subtema = displayPdfTitle(file.title, module.name);
                    const unavailable = file.importStatus !== "ready" || (!file.driveFileId && file.storageBackend === "drive");
                    return (
                      <a
                        key={file.id}
                        href={unavailable ? undefined : `/api/files/${file.id}`}
                        target={unavailable ? undefined : "_blank"}
                        rel={unavailable ? undefined : "noopener noreferrer"}
                        className={`flex items-center gap-3 border-b border-surface-border/50 px-4 py-3.5 transition last:border-b-0 sm:px-5 ${unavailable ? "cursor-not-allowed opacity-55" : "hover:bg-white/[0.035]"}`}
                      >
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-500/10 text-brand-300"><FileText className="h-4 w-4" /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{file.label}</span>
                          {subtema && <span className="block truncate text-xs text-brand-200/80">{subtema}</span>}
                          <span className="block truncate text-[11px] text-ink-faint">{file.fileName}{file.sizeBytes ? ` · ${formatBytes(file.sizeBytes)}` : ""}{unavailable ? " · indisponível" : ""}</span>
                        </span>
                        {!unavailable && <Download className="h-4 w-4 shrink-0 text-ink-muted" />}
                      </a>
                    );
                  })}
                </div>
              </details>
            ))}
          </Card>
        </section>
      )}

      <section>
        <SectionHeading eyebrow="Aulas" title="Lista de aulas" description="Os exemplos ficam dentro da aula fonte. Selecione um vídeo para assistir; o progresso é salvo automaticamente." />
        <Card className="overflow-hidden">
          {module.sections.length ? module.sections.map((section, index) => (
            <div key={section.id} className="border-b border-surface-border last:border-b-0">
              <LessonRow lesson={section} number={String(index + 1).padStart(2, "0")} />
              {section.examples.length > 0 && (
                <div className="border-t border-surface-border/60 bg-white/[0.015]">
                  {section.examples.map((example) => (
                    <div key={example.id} className="border-b border-surface-border/50 last:border-b-0">
                      <LessonRow lesson={example} number="" compact />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )) : (
            <div className="px-5 py-14 text-center"><Circle className="mx-auto mb-3 h-8 w-8 text-ink-faint" /><p className="text-sm text-ink-muted">Nenhuma aula neste módulo ainda.</p></div>
          )}
        </Card>
      </section>

    </div>
  );
}
