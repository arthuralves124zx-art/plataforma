import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, CheckCircle2, Clock3, Download, FileText, ListVideo } from "lucide-react";
import { currentUser } from "@/lib/auth";
import { getLessonForUser } from "@/lib/queries";
import { aiAssistantEnabled } from "@/lib/env";
import { VideoPlayer, type PlayerLesson } from "@/components/video-player";
import { LessonSidebarList, type LessonSidebarSibling } from "@/components/lesson-sidebar-list";
import { prisma } from "@/lib/db";
import { Badge, Card, ProgressBar } from "@/components/ui";
import { formatBytes } from "@/lib/client/api";
import { displayPdfTitle, PDF_CATEGORY_LABELS, type PdfCategory } from "@/lib/pdf-catalog";

export default async function WatchPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { id } = await params;
  const { t } = await searchParams;
  const requestedStart = Number(t);
  const startAtSec = Number.isFinite(requestedStart) && requestedStart > 0 ? Math.floor(requestedStart) : null;
  const user = await currentUser();
  if (!user) redirect("/login");
  const lesson = await getLessonForUser(id, user.id).catch(() => null);
  if (!lesson) notFound();

  const unavailable = lesson.importStatus !== "ready" || (!lesson.driveFileId && lesson.storageBackend === "drive");
  const moduleProgress = await prisma.lessonProgress.findMany({
    where: { userId: user.id, lessonId: { in: lesson.siblings.map((s) => s.id) } },
  });
  const sources = lesson.siblings.filter((s) => !s.parentLessonId);
  const examplesByParent = new Map<string, LessonSidebarSibling[]>();
  for (const sibling of lesson.siblings) {
    if (!sibling.parentLessonId) continue;
    const group = examplesByParent.get(sibling.parentLessonId) ?? [];
    group.push(sibling);
    examplesByParent.set(sibling.parentLessonId, group);
  }
  const sourceIds = new Set(sources.map((s) => s.id));
  const completedCount = moduleProgress.filter((p) => p.completed && sourceIds.has(p.lessonId)).length;
  const modulePercent = sources.length ? Math.round((completedCount / sources.length) * 100) : 0;

  const moduleFiles = await prisma.moduleFile.findMany({
    where: { moduleId: lesson.module.id },
    orderBy: [{ category: "asc" }, { position: "asc" }],
    select: {
      id: true,
      title: true,
      label: true,
      fileName: true,
      category: true,
      sizeBytes: true,
      importStatus: true,
      driveFileId: true,
      storageBackend: true,
    },
  });

  const sections = sources.map((source) => ({
    source,
    examples: examplesByParent.get(source.id) ?? [],
  }));
  const progressByLesson = Object.fromEntries(
    moduleProgress.map((progress) => [
      progress.lessonId,
      {
        positionSec: progress.positionSec,
        percent: progress.percent,
        completed: progress.completed,
      },
    ]),
  );

  const playerLesson: PlayerLesson = {
    id: lesson.id,
    title: lesson.title,
    description: lesson.description,
    durationSec: lesson.durationSec,
    module: {
      id: lesson.module.id,
      name: lesson.module.name,
      subject: { name: lesson.module.subject.name, accent: lesson.module.subject.accent },
    },
    progress: lesson.progress,
    siblings: lesson.siblings,
    nextLessonId: lesson.nextLessonId,
    prevLessonId: lesson.prevLessonId,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 text-sm text-ink-muted">
        <Link href={`/materias/${lesson.module.subject.slug}`} className="transition hover:text-ink">{lesson.module.subject.name}</Link>
        <span className="text-ink-faint">/</span>
        <Link href={`/modulos/${lesson.module.id}`} className="transition hover:text-ink">{lesson.module.name}</Link>
        <span className="text-ink-faint">/</span>
        {lesson.parent ? (
          <span>Exemplo de <Link href={`/assistir/${lesson.parent.id}`} className="text-brand-300 hover:text-brand-200">{lesson.parent.title}</Link></span>
        ) : (
          <span className="text-ink">Aula {lesson.position + 1}</span>
        )}
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          {unavailable ? (
            <div className="grid aspect-video place-items-center rounded-2xl border border-amber-500/30 bg-amber-500/5 text-center">
              <div>
                <Clock3 className="mx-auto mb-4 h-10 w-10 text-amber-300" />
                <h2 className="font-display text-xl font-bold">Vídeo em importação</h2>
                <p className="mt-2 text-sm text-ink-muted">Este vídeo ainda não possui arquivo disponível no storage.</p>
              </div>
            </div>
          ) : <VideoPlayer lesson={playerLesson} aiAssistantEnabled={aiAssistantEnabled()} startAtSec={startAtSec} />}

          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">{lesson.title}</h1>
              {lesson.parent && <Badge tone="neutral">Exemplo</Badge>}
              {lesson.progress?.completed && <Badge tone="green"><CheckCircle2 className="h-3 w-3" /> Concluída</Badge>}
            </div>
            {lesson.description && <p className="mt-3 max-w-3xl text-sm leading-relaxed text-ink-muted">{lesson.description}</p>}
          </div>

          {moduleFiles.length > 0 && (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 border-b border-surface-border px-4 py-3.5 sm:px-5">
                <FileText className="h-4 w-4 text-brand-300" />
                <h2 className="font-display text-sm font-bold">PDFs do módulo</h2>
                <Badge tone="neutral">{moduleFiles.length}</Badge>
                <Link href={`/modulos/${lesson.module.id}`} className="ml-auto text-[11px] text-ink-muted transition hover:text-ink">Ver módulo</Link>
              </div>
              <div>
                {moduleFiles.map((file) => {
                  const unavailable = file.importStatus !== "ready" || (!file.driveFileId && file.storageBackend === "drive");
                  const subtema = displayPdfTitle(file.title, lesson.module.name);
                  return (
                    <a
                      key={file.id}
                      href={unavailable ? undefined : `/api/files/${file.id}`}
                      target={unavailable ? undefined : "_blank"}
                      rel={unavailable ? undefined : "noopener noreferrer"}
                      className={`flex items-center gap-3 border-b border-surface-border/50 px-4 py-3 transition last:border-b-0 sm:px-5 ${unavailable ? "cursor-not-allowed opacity-55" : "hover:bg-white/[0.035]"}`}
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-500/10 text-brand-300"><FileText className="h-4 w-4" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">
                          {file.label}
                          <span className="ml-2 text-[10px] font-semibold uppercase tracking-wide text-brand-200/70">{PDF_CATEGORY_LABELS[file.category as PdfCategory] ?? file.category}</span>
                        </span>
                        {subtema && <span className="block truncate text-xs text-brand-200/80">{subtema}</span>}
                        <span className="block truncate text-[11px] text-ink-faint">{file.fileName}{file.sizeBytes ? ` · ${formatBytes(Number(file.sizeBytes))}` : ""}{unavailable ? " · indisponível" : ""}</span>
                      </span>
                      {!unavailable && <Download className="h-4 w-4 shrink-0 text-ink-muted" />}
                    </a>
                  );
                })}
              </div>
            </Card>
          )}
        </div>

        <aside className="xl:sticky xl:top-24 xl:self-start">
          <Card className="overflow-hidden">
            <div className="border-b border-surface-border p-4">
              <div className="mb-3 flex items-center gap-2"><ListVideo className="h-4 w-4 text-brand-300" /><h2 className="font-display text-sm font-bold">Aulas do módulo</h2></div>
              <div className="mb-2 flex items-center justify-between text-[11px] text-ink-muted"><span>{completedCount} de {sources.length} aulas concluídas</span><span className="font-bold text-brand-200">{modulePercent}%</span></div>
              <ProgressBar value={modulePercent} tone={modulePercent === 100 ? "green" : "brand"} />
            </div>
            <LessonSidebarList
              moduleId={lesson.module.id}
              sections={sections}
              activeId={lesson.id}
              progressByLesson={progressByLesson}
            />
          </Card>
          <Link href={`/modulos/${lesson.module.id}`} className="mt-3 inline-flex items-center gap-2 text-xs text-ink-muted transition hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" /> Ver todos os módulos</Link>
        </aside>
      </div>
    </div>
  );
}
