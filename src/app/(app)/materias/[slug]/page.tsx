import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, BookOpen, FileText, Play } from "lucide-react";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getSubject } from "@/lib/queries";
import { SubjectIcon } from "@/components/subject-icon";
import { Badge, Card, ProgressBar, SectionHeading } from "@/components/ui";
import { groupByFront } from "@/lib/fronts";

export default async function SubjectPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = (await currentUser())!;
  const subject = await getSubject(slug).catch(() => null);
  if (!subject) notFound();

  const sourcesByModule = new Map(
    subject.modules.map((module) => [module.id, module.lessons.filter((lesson) => !lesson.parentLessonId)]),
  );
  const examplesByModule = new Map(
    subject.modules.map((module) => [module.id, module.lessons.filter((lesson) => lesson.parentLessonId).length]),
  );
  const sourceIds = [...sourcesByModule.values()].flatMap((lessons) => lessons.map((lesson) => lesson.id));
  const progress = await prisma.lessonProgress.findMany({
    where: { userId: user.id, lessonId: { in: sourceIds } },
  });
  const fronts = groupByFront(subject.modules, subject.name);

  return (
    <div className="space-y-8">
      <Link href="/materias" className="inline-flex items-center gap-2 text-sm text-ink-muted transition hover:text-ink"><ArrowLeft className="h-4 w-4" /> Todas as matérias</Link>

      <header className="relative overflow-hidden rounded-3xl border border-surface-border bg-surface/60 p-7 sm:p-9">
        <div className="absolute -right-20 -top-24 h-72 w-72 rounded-full opacity-10 blur-3xl" style={{ background: subject.accent }} />
        <div className="relative flex flex-wrap items-center gap-5">
          <div className="grid h-16 w-16 place-items-center rounded-2xl border" style={{ borderColor: `${subject.accent}44`, background: `${subject.accent}16`, color: subject.accent }}>
            <SubjectIcon name={subject.icon} className="h-8 w-8" />
          </div>
          <div>
            <p className="eyebrow mb-2">Matéria</p>
            <h1 className="font-display text-3xl font-extrabold tracking-tight">{subject.name}</h1>
            <p className="mt-2 max-w-2xl text-sm text-ink-muted">{subject.description}</p>
          </div>
          <div className="ml-auto flex gap-2">
            <Badge tone="neutral">{fronts.length} frentes</Badge>
            <Badge tone="neutral">{subject.modules.length} módulos</Badge>
            <Badge tone="neutral">{sourceIds.length} aulas</Badge>
            <Badge tone="neutral">{[...examplesByModule.values()].reduce((a, b) => a + b, 0)} exemplos</Badge>
          </div>
        </div>
      </header>

      <section className="space-y-10">
        <SectionHeading eyebrow="Conteúdo programático" title="Módulos por frente" description="Selecione um módulo para ver suas aulas." />
        {fronts.map((group) => (
          <div key={group.code} className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-surface-border pb-3">
              <div>
                <p className="eyebrow mb-1">{group.label}</p>
                <p className="max-w-3xl text-sm text-ink-muted">{group.description}</p>
              </div>
              <Badge tone="neutral">{group.modules.length} módulos</Badge>
            </div>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {group.modules.map((module, index) => {
                const sources = sourcesByModule.get(module.id) ?? [];
                const examples = examplesByModule.get(module.id) ?? 0;
                const total = sources.length;
                const done = progress.filter((p) => sources.some((l) => l.id === p.lessonId) && p.completed).length;
                const percent = total ? Math.round((done / total) * 100) : 0;
                return (
                  <Link key={module.id} href={`/modulos/${module.id}`} className="card card-hover group flex flex-col p-6">
                    <div className="flex items-start justify-between">
                      <span className="grid h-10 w-10 place-items-center rounded-xl border font-display text-sm font-bold" style={{ borderColor: `${subject.accent}33`, background: `${subject.accent}12`, color: subject.accent }}>
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <ArrowRight className="h-4 w-4 text-ink-faint transition group-hover:translate-x-1 group-hover:text-brand-300" />
                    </div>
                    <h3 className="mt-5 font-display text-lg font-bold">{module.name}</h3>
                    <p className="mt-2 flex-1 text-sm leading-relaxed text-ink-muted">{module.description || "Módulo de estudos."}</p>
                    <div className="mt-6 flex items-center gap-2 text-xs text-ink-faint">
                      <BookOpen className="h-3.5 w-3.5" /> {total} aulas
                      {examples > 0 && <span>· {examples} exemplos</span>}
                      {module._count.files > 0 && <span className="flex items-center gap-1 text-brand-200"><FileText className="h-3.5 w-3.5" /> {module._count.files} PDFs</span>}
                      {done > 0 && <span className="ml-auto flex items-center gap-1 text-emerald-300"><Play className="h-3 w-3" /> {done} concluídas</span>}
                    </div>
                    <ProgressBar value={percent} className="mt-3" tone={percent === 100 ? "green" : "brand"} />
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
