import Link from "next/link";
import { ArrowRight, BookOpen, FileText, Layers3 } from "lucide-react";
import { getCatalog } from "@/lib/queries";
import { SubjectIcon } from "@/components/subject-icon";
import { Badge, Card, EmptyState, SectionHeading } from "@/components/ui";
import { GlowCard } from "@/components/ui/spotlight-card";

export const metadata = { title: "Matérias" };

export default async function SubjectsPage() {
  const subjects = await getCatalog();

  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow mb-3">Biblioteca</p>
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Matérias</h1>
        <p className="mt-3 text-sm text-ink-muted">Escolha um caminho de estudos e explore seus módulos.</p>
      </header>

      <SectionHeading title={`${subjects.length} matérias disponíveis`} description="Cada matéria reúne módulos organizados em uma sequência de aprendizado." />
      {subjects.length ? (
        <div className="grid gap-5 md:grid-cols-2">
          {subjects.map((subject, index) => (
            <GlowCard key={subject.id} asChild customSize glowColor="purple" className="card card-hover group relative overflow-hidden p-7">
              <Link href={`/materias/${subject.slug}`}>
                <div className="absolute inset-x-0 top-0 h-px opacity-60" style={{ background: `linear-gradient(90deg, transparent, ${subject.accent}, transparent)` }} />
                <div className="absolute -right-16 -top-16 h-48 w-48 rounded-full opacity-[0.07] blur-3xl" style={{ background: subject.accent }} />
                <div className="relative flex items-start gap-5">
                  <div className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl border" style={{ borderColor: `${subject.accent}44`, background: `${subject.accent}16`, color: subject.accent }}>
                    <SubjectIcon name={subject.icon} className="h-8 w-8" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-ink-faint">Matéria {String(index + 1).padStart(2, "0")}</p>
                        <h2 className="mt-1 font-display text-2xl font-bold">{subject.name}</h2>
                      </div>
                      <ArrowRight className="mt-1 h-5 w-5 text-ink-faint transition group-hover:translate-x-1 group-hover:text-brand-300" />
                    </div>
                    <p className="mt-3 text-sm leading-relaxed text-ink-muted">{subject.description}</p>
                    <div className="mt-6 flex flex-wrap gap-2">
                      <Badge tone="neutral"><Layers3 className="h-3 w-3" /> {subject.modules.length} módulos</Badge>
                      <Badge tone="neutral"><BookOpen className="h-3 w-3" /> {subject.lessonCount} aulas</Badge>
                      {subject.fileCount > 0 && <Badge tone="neutral"><FileText className="h-3 w-3" /> {subject.fileCount} PDFs</Badge>}
                      {subject.exampleCount > 0 && <Badge tone="neutral">{subject.exampleCount} exemplos</Badge>}
                    </div>
                  </div>
                </div>
                <div className="relative mt-6 flex flex-wrap gap-2 border-t border-surface-border pt-5">
                  {subject.modules.slice(0, 4).map((module) => (
                    <span key={module.id} className="rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-ink-muted">{module.name}</span>
                  ))}
                  {subject.modules.length > 4 && <span className="px-2 py-1.5 text-[11px] text-ink-faint">+{subject.modules.length - 4}</span>}
                </div>
              </Link>
            </GlowCard>
          ))}
        </div>
      ) : (
        <EmptyState title="Nenhuma matéria cadastrada" description="O administrador pode criar matérias no painel." />
      )}
    </div>
  );
}
