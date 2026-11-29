import Link from "next/link";
import { CheckCircle2, Clock3, Trophy } from "lucide-react";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getDashboard } from "@/lib/queries";
import { Badge, Card, ProgressBar, SectionHeading } from "@/components/ui";
import { formatTime } from "@/lib/client/api";

export const metadata = { title: "Progresso" };

export default async function ProgressPage() {
  const user = (await currentUser())!;
  const [dashboard, progress] = await Promise.all([
    getDashboard(user.id),
    prisma.lessonProgress.findMany({
      where: { userId: user.id },
      orderBy: { lastAccessedAt: "desc" },
      include: { lesson: { include: { module: { include: { subject: true } } } } },
    }),
  ]);
  const completed = progress.filter((p) => p.completed);
  const inProgress = progress.filter((p) => !p.completed && p.positionSec > 0);
  const watched = progress.reduce((sum, p) => sum + p.positionSec, 0);

  return (
    <div className="space-y-9">
      <header>
        <p className="eyebrow mb-3">Seu desempenho</p>
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Progresso</h1>
        <p className="mt-3 text-sm text-ink-muted">Um panorama da sua jornada em cada matéria.</p>
      </header>

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          { label: "Aulas concluídas", value: `${completed.length}`, icon: CheckCircle2, tone: "text-emerald-300" },
          { label: "Tempo de estudo", value: formatTime(watched), icon: Clock3, tone: "text-aqua-300" },
          { label: "Progresso geral", value: `${dashboard.stats.overallPercent}%`, icon: Trophy, tone: "text-brand-300" },
        ].map((stat) => (
          <Card key={stat.label} className="p-6">
            <stat.icon className={`mb-4 h-5 w-5 ${stat.tone}`} />
            <p className="font-display text-2xl font-bold">{stat.value}</p>
            <p className="mt-1 text-xs text-ink-muted">{stat.label}</p>
          </Card>
        ))}
      </div>

      <section>
        <SectionHeading eyebrow="Por matéria" title="Módulos em andamento" />
        <div className="grid gap-4 md:grid-cols-2">
          {dashboard.modules.map((module) => (
            <Link key={module.id} href={`/modulos/${module.id}`} className="card card-hover p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold" style={{ color: module.accent }}>{module.subjectName}</span>
                <Badge tone={module.percent === 100 ? "green" : "neutral"}>{module.percent}%</Badge>
              </div>
              <h3 className="mt-3 font-display text-lg font-bold">{module.name}</h3>
              <p className="mt-1 text-xs text-ink-muted">{module.completed}/{module.lessonCount} aulas concluídas</p>
              <ProgressBar value={module.percent} className="mt-4" tone={module.percent === 100 ? "green" : "brand"} />
            </Link>
          ))}
        </div>
      </section>

      <section>
        <SectionHeading eyebrow="Histórico" title="Aulas assistidas" />
        <Card className="divide-y divide-surface-border">
          {progress.length ? progress.map((p) => (
            <Link key={p.id} href={`/assistir/${p.lessonId}`} className="flex items-center gap-4 px-4 py-3.5 transition hover:bg-white/5">
              <span className={`grid h-9 w-9 place-items-center rounded-lg ${p.completed ? "bg-emerald-500/10" : "bg-brand-500/10"}`}>
                {p.completed ? <CheckCircle2 className="h-4 w-4 text-emerald-300" /> : <Clock3 className="h-4 w-4 text-brand-300" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.lesson.title}</span>
                <span className="block truncate text-xs text-ink-muted">{p.lesson.module.subject.name} · {p.lesson.module.name}</span>
              </span>
              <span className="hidden w-32 sm:block"><ProgressBar value={p.percent} /></span>
              <span className="w-12 text-right text-xs font-semibold text-ink-muted">{Math.round(p.percent)}%</span>
            </Link>
          )) : <p className="px-4 py-12 text-center text-sm text-ink-muted">Comece uma aula para registrar seu progresso.</p>}
        </Card>
      </section>
    </div>
  );
}
