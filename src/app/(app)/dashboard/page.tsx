import Link from "next/link";
import { ArrowRight, BookOpen, CheckCircle2, Clock3, Flame, Play, Sparkles } from "lucide-react";
import { currentUser } from "@/lib/auth";
import { getDashboard } from "@/lib/queries";
import { SubjectIcon } from "@/components/subject-icon";
import { Badge, Card, EmptyState, ProgressBar, SectionHeading } from "@/components/ui";
import { GlowCard } from "@/components/ui/spotlight-card";
import { formatTime } from "@/lib/client/api";

export const metadata = { title: "Início" };

export default async function DashboardPage() {
  const user = (await currentUser())!;
  const data = await getDashboard(user.id);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const firstName = user.name.split(" ")[0];

  return (
    <div className="space-y-12">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-3xl border border-brand-500/20 bg-gradient-to-br from-brand-900/40 via-surface/70 to-surface/40 p-7 sm:p-10">
        <div className="pointer-events-none absolute -right-20 -top-28 h-80 w-80 rounded-full bg-brand-500/20 blur-3xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-8">
          <div className="max-w-2xl">
            <p className="eyebrow mb-3 flex items-center gap-2"><Sparkles className="h-3.5 w-3.5" /> Sua jornada de estudos</p>
            <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-[42px] sm:leading-[1.1]">
              {greeting}, <span className="bg-brand-gradient bg-clip-text text-transparent">{firstName}</span>.
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-ink-muted sm:text-base">
              Retome de onde parou ou explore um novo módulo. Cada aula concluída aproxima você do próximo nível.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href={data.continueWatching[0] ? `/assistir/${data.continueWatching[0].lessonId}` : "/materias"} className="btn-primary">
                <Play className="h-4 w-4 fill-current" /> Continuar estudando
              </Link>
              <Link href="/materias" className="btn-ghost">Explorar matérias <ArrowRight className="h-4 w-4" /></Link>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:min-w-64">
            {[
              { label: "Progresso geral", value: `${data.stats.overallPercent}%`, icon: Flame },
              { label: "Aulas concluídas", value: `${data.stats.completedLessons}`, icon: CheckCircle2 },
              { label: "Horas assistidas", value: `${data.stats.watchedHours}h`, icon: Clock3 },
              { label: "Aulas disponíveis", value: `${data.stats.totalLessons}`, icon: BookOpen },
            ].map((stat) => (
              <div key={stat.label} className="rounded-2xl border border-white/8 bg-white/[0.035] p-4">
                <stat.icon className="mb-3 h-4 w-4 text-brand-300" />
                <p className="font-display text-xl font-bold">{stat.value}</p>
                <p className="mt-0.5 text-[11px] text-ink-muted">{stat.label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Subjects */}
      <section>
        <SectionHeading
          eyebrow="Biblioteca"
          title="Matérias"
          description="Escolha uma área e navegue pelos módulos disponíveis."
          action={<Link href="/materias" className="text-sm font-semibold text-brand-300 hover:text-brand-200">Ver todas <ArrowRight className="ml-1 inline h-3.5 w-3.5" /></Link>}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          {data.subjects.map((subject) => (
            <GlowCard key={subject.id} asChild customSize glowColor="purple" className="card card-hover group relative overflow-hidden p-6">
              <Link href={`/materias/${subject.slug}`}>
                <div className="absolute -right-8 -top-8 h-32 w-32 rounded-full opacity-[0.08] blur-2xl" style={{ background: subject.accent }} />
                <div className="flex items-start gap-4">
                  <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border" style={{ borderColor: `${subject.accent}44`, background: `${subject.accent}18`, color: subject.accent }}>
                    <SubjectIcon name={subject.icon} className="h-6 w-6" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-lg font-bold">{subject.name}</h3>
                      <ArrowRight className="h-4 w-4 text-ink-faint transition group-hover:translate-x-1 group-hover:text-brand-300" />
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-sm text-ink-muted">{subject.description}</p>
                    <div className="mt-5 flex gap-2">
                      <Badge tone="neutral">{subject.modules.length} módulos</Badge>
                      <Badge tone="neutral">{subject.lessonCount} aulas</Badge>
                      {subject.exampleCount > 0 && <Badge tone="neutral">{subject.exampleCount} exemplos</Badge>}
                    </div>
                  </div>
                </div>
              </Link>
            </GlowCard>
          ))}
        </div>
      </section>

      <div className="grid gap-8 xl:grid-cols-[1.35fr_1fr]">
        <section>
          <SectionHeading eyebrow="Continue de onde parou" title="Retomar estudos" />
          {data.continueWatching.length ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {data.continueWatching.map((item) => (
                <GlowCard key={item.lessonId} asChild customSize glowColor="blue" className="card card-hover group relative overflow-hidden p-4">
                  <Link href={`/assistir/${item.lessonId}`}>
                    <div className="mb-3 flex h-28 items-center justify-center overflow-hidden rounded-xl border border-white/5 bg-gradient-to-br from-surface-hover to-surface">
                      <span className="grid h-11 w-11 place-items-center rounded-full border border-white/10 bg-black/40 transition group-hover:scale-110 group-hover:border-brand-400/50">
                        <Play className="h-4 w-4 fill-current text-white" />
                      </span>
                      <span className="absolute bottom-3 right-3 rounded-md bg-black/70 px-2 py-1 text-[10px] font-semibold text-white">{formatTime(item.durationSec)}</span>
                    </div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: item.subjectAccent }}>{item.subjectName}</p>
                    <h3 className="mt-1 truncate text-sm font-semibold">{item.title}</h3>
                    <p className="mt-0.5 truncate text-xs text-ink-faint">{item.moduleName}</p>
                    <div className="mt-3 flex items-center gap-3">
                      <ProgressBar value={item.percent} className="flex-1" />
                      <span className="text-[10px] font-semibold text-ink-muted">{Math.round(item.percent)}%</span>
                    </div>
                  </Link>
                </GlowCard>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<BookOpen className="h-8 w-8" />}
              title="Nenhuma aula iniciada ainda"
              description="Escolha uma matéria e comece sua primeira aula. Seu progresso aparecerá aqui."
              action={<Link href="/materias" className="btn-primary">Explorar matérias</Link>}
            />
          )}
        </section>

        <section>
          <SectionHeading eyebrow="Atividade" title="Últimas aulas" />
          <Card className="divide-y divide-surface-border p-2">
            {data.recentActivity.length ? data.recentActivity.map((item) => (
              <Link key={`${item.lessonId}-${item.watchedAt}`} href={`/assistir/${item.lessonId}`} className="flex items-center gap-3 rounded-xl px-3 py-3 transition hover:bg-white/5">
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-500/10"><Play className="h-3.5 w-3.5 text-brand-300" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{item.title}</span>
                  <span className="block text-[11px] text-ink-faint">{item.subjectName}</span>
                </span>
                <span className="shrink-0 text-[10px] text-ink-faint">{new Date(item.watchedAt).toLocaleDateString("pt-BR")}</span>
              </Link>
            )) : <p className="px-3 py-8 text-center text-sm text-ink-muted">Suas aulas assistidas aparecerão aqui.</p>}
          </Card>
        </section>
      </div>

      <section>
        <SectionHeading eyebrow="Em andamento" title="Módulos recentes" description="Continue de onde você deixou em cada módulo." />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.modules.map((module) => (
            <GlowCard key={module.id} asChild customSize glowColor="purple" className="card card-hover p-5">
              <Link href={`/modulos/${module.id}`}>
                <div className="flex items-center justify-between gap-3">
                  <span className="h-2 w-2 rounded-full" style={{ background: module.accent, boxShadow: `0 0 12px ${module.accent}` }} />
                  <span className="text-[11px] text-ink-faint">{module.subjectName}</span>
                </div>
                <h3 className="mt-3 font-display text-base font-bold">{module.name}</h3>
                <p className="mt-1 text-xs text-ink-muted">{module.completed} de {module.lessonCount} aulas</p>
                <ProgressBar value={module.percent} className="mt-4" tone={module.percent === 100 ? "green" : "brand"} />
              </Link>
            </GlowCard>
          ))}
        </div>
      </section>
    </div>
  );
}
