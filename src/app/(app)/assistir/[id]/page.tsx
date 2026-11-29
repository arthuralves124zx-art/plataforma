import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, Clock3, CornerDownRight, ListVideo, Play } from "lucide-react";
import { currentUser } from "@/lib/auth";
import { getLessonForUser } from "@/lib/queries";
import { VideoPlayer, type PlayerLesson } from "@/components/video-player";
import { prisma } from "@/lib/db";
import { Badge, Card, ProgressBar } from "@/components/ui";
import { formatTime } from "@/lib/client/api";

type Sibling = {
  id: string;
  title: string;
  position: number;
  durationSec: number | null;
  importStatus: string;
  parentLessonId?: string | null;
};

function SiblingRow({ sibling, activeId, progress, number, compact = false }: {
  sibling: Sibling;
  activeId: string;
  progress?: { positionSec: number; percent: number; completed: boolean };
  number: string;
  compact?: boolean;
}) {
  const active = sibling.id === activeId;
  return (
    <Link href={`/assistir/${sibling.id}`} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 transition ${active ? "bg-brand-500/12 text-white" : "text-ink-muted hover:bg-white/5 hover:text-ink"}`}>
      <span className={`grid shrink-0 place-items-center rounded-lg ${compact ? "h-7 w-7" : "h-8 w-8"} text-[11px] font-bold ${progress?.completed ? "bg-emerald-500/15 text-emerald-300" : active ? "bg-brand-500/20 text-brand-200" : "bg-white/5 text-ink-faint"}`}>
        {progress?.completed ? <CheckCircle2 className="h-4 w-4" /> : compact ? <CornerDownRight className="h-3.5 w-3.5" /> : number}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate ${compact ? "text-[11px]" : "text-xs"} font-medium`}>{sibling.title}</span>
        <span className="mt-0.5 flex items-center gap-1 text-[10px] text-ink-faint"><Clock3 className="h-3 w-3" /> {formatTime(sibling.durationSec)}{progress && !progress.completed && progress.percent > 0 && <span className="ml-1 text-brand-300">· {Math.round(progress.percent)}%</span>}</span>
      </span>
      {active && <Play className="h-3.5 w-3.5 fill-current text-brand-300" />}
    </Link>
  );
}

export default async function WatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = (await currentUser())!;
  const lesson = await getLessonForUser(id, user.id).catch(() => null);
  if (!lesson) notFound();

  const unavailable = lesson.importStatus !== "ready" || (!lesson.driveFileId && lesson.storageBackend === "drive");
  const moduleProgress = await prisma.lessonProgress.findMany({
    where: { userId: user.id, lessonId: { in: lesson.siblings.map((s) => s.id) } },
  });
  const sources = lesson.siblings.filter((s) => !s.parentLessonId);
  const examplesByParent = new Map<string, Sibling[]>();
  for (const sibling of lesson.siblings) {
    if (!sibling.parentLessonId) continue;
    const group = examplesByParent.get(sibling.parentLessonId) ?? [];
    group.push(sibling);
    examplesByParent.set(sibling.parentLessonId, group);
  }
  const sourceIds = new Set(sources.map((s) => s.id));
  const completedCount = moduleProgress.filter((p) => p.completed && sourceIds.has(p.lessonId)).length;
  const modulePercent = sources.length ? Math.round((completedCount / sources.length) * 100) : 0;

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
          ) : <VideoPlayer lesson={playerLesson} />}

          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">{lesson.title}</h1>
              {lesson.parent && <Badge tone="neutral">Exemplo</Badge>}
              {lesson.progress?.completed && <Badge tone="green"><CheckCircle2 className="h-3 w-3" /> Concluída</Badge>}
            </div>
            {lesson.description && <p className="mt-3 max-w-3xl text-sm leading-relaxed text-ink-muted">{lesson.description}</p>}
          </div>
        </div>

        <aside className="xl:sticky xl:top-24 xl:self-start">
          <Card className="overflow-hidden">
            <div className="border-b border-surface-border p-4">
              <div className="mb-3 flex items-center gap-2"><ListVideo className="h-4 w-4 text-brand-300" /><h2 className="font-display text-sm font-bold">Aulas do módulo</h2></div>
              <div className="mb-2 flex items-center justify-between text-[11px] text-ink-muted"><span>{completedCount} de {sources.length} aulas concluídas</span><span className="font-bold text-brand-200">{modulePercent}%</span></div>
              <ProgressBar value={modulePercent} tone={modulePercent === 100 ? "green" : "brand"} />
            </div>
            <div className="max-h-[55vh] overflow-y-auto overscroll-contain p-2 sm:max-h-[60vh]">
              {sources.map((source, index) => (
                <div key={source.id} className="border-b border-surface-border/50 pb-1 last:border-b-0">
                  <SiblingRow sibling={source} activeId={lesson.id} progress={moduleProgress.find((p) => p.lessonId === source.id)} number={String(index + 1).padStart(2, "0")} />
                  {(examplesByParent.get(source.id)?.length ?? 0) > 0 && (
                    <div className="ml-5 border-l border-brand-500/25 pl-1">
                      {examplesByParent.get(source.id)!.map((example) => (
                        <SiblingRow key={example.id} sibling={example} activeId={lesson.id} progress={moduleProgress.find((p) => p.lessonId === example.id)} number="" compact />
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>
          <Link href={`/modulos/${lesson.module.id}`} className="mt-3 inline-flex items-center gap-2 text-xs text-ink-muted transition hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" /> Ver todos os módulos</Link>
        </aside>
      </div>
    </div>
  );
}
