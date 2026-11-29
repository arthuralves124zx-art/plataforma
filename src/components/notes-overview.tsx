"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, BookOpen, Clock3, Layers, PenLine, Search } from "lucide-react";
import { formatTime } from "@/lib/client/api";
import { Badge, Card, EmptyState } from "./ui";

export type OverviewNote = {
  id: string;
  content: string;
  drawing: string | null;
  positionSec: number | null;
  createdAt: string;
  updatedAt: string;
  lesson: {
    id: string;
    title: string;
    position: number;
    module: {
      id: string;
      name: string;
      subject: { name: string; slug: string; accent: string };
    };
  };
};

type Group = {
  key: string;
  moduleId: string;
  subjectName: string;
  moduleName: string;
  accent: string;
  notes: OverviewNote[];
};

export function NotesOverview({ notes, subjects }: { notes: OverviewNote[]; subjects: { slug: string; name: string }[] }) {
  const [search, setSearch] = useState("");
  const [subjectFilter, setSubjectFilter] = useState("");

  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    return notes.filter((note) => {
      if (subjectFilter && note.lesson.module.subject.slug !== subjectFilter) return false;
      if (!term) return true;
      return [note.content, note.lesson.title, note.lesson.module.name, note.lesson.module.subject.name]
        .some((value) => value.toLocaleLowerCase("pt-BR").includes(term));
    });
  }, [notes, search, subjectFilter]);

  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const note of filtered) {
      const moduleInfo = note.lesson.module;
      const key = `${moduleInfo.subject.slug}::${moduleInfo.id}`;
      const group = map.get(key) ?? {
        key,
        moduleId: moduleInfo.id,
        subjectName: moduleInfo.subject.name,
        moduleName: moduleInfo.name,
        accent: moduleInfo.subject.accent,
        notes: [],
      };
      group.notes.push(note);
      map.set(key, group);
    }
    return [...map.values()];
  }, [filtered]);

  const lessonCount = new Set(filtered.map((note) => note.lesson.id)).size;
  const moduleCount = new Set(filtered.map((note) => note.lesson.module.id)).size;

  return (
    <div className="space-y-9">
      <header>
        <p className="eyebrow mb-3">Seu caderno</p>
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Anotações</h1>
        <p className="mt-3 text-sm text-ink-muted">Tudo o que você escreveu e desenhou durante as aulas, organizado por módulo.</p>
      </header>

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          { label: "Anotações salvas", value: String(filtered.length), icon: PenLine, tone: "text-brand-300" },
          { label: "Aulas anotadas", value: String(lessonCount), icon: BookOpen, tone: "text-aqua-300" },
          { label: "Módulos", value: String(moduleCount), icon: Layers, tone: "text-emerald-300" },
        ].map((stat) => (
          <Card key={stat.label} className="p-6">
            <stat.icon className={`mb-4 h-5 w-5 ${stat.tone}`} />
            <p className="font-display text-2xl font-bold">{stat.value}</p>
            <p className="mt-1 text-xs text-ink-muted">{stat.label}</p>
          </Card>
        ))}
      </div>

      {notes.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full flex-1 sm:min-w-[220px] sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar anotação, aula ou módulo…"
              aria-label="Buscar anotações"
              className="w-full rounded-xl border border-surface-border bg-surface/70 py-2.5 pl-10 pr-4 text-sm outline-none transition placeholder:text-ink-faint focus:border-brand-500/60 focus:ring-4 focus:ring-brand-500/10"
            />
          </div>
          <select
            value={subjectFilter}
            onChange={(event) => setSubjectFilter(event.target.value)}
            aria-label="Filtrar por matéria"
            className="input w-full cursor-pointer py-2.5 sm:w-auto sm:min-w-[180px]"
          >
            <option value="">Todas as matérias</option>
            {subjects.map((subject) => (
              <option key={subject.slug} value={subject.slug}>{subject.name}</option>
            ))}
          </select>
        </div>
      )}

      {notes.length === 0 ? (
        <EmptyState
          icon={<PenLine className="h-8 w-8" />}
          title="Nenhuma anotação ainda"
          description="Abra uma aula, clique em Anotações ao lado de “Próxima aula” e registre texto ou desenhos. Eles aparecerão aqui."
          action={<Link href="/materias" className="btn-primary">Explorar matérias</Link>}
        />
      ) : groups.length === 0 ? (
        <EmptyState
          icon={<Search className="h-8 w-8" />}
          title="Nenhuma anotação encontrada"
          description="Tente outro termo ou selecione todas as matérias."
          action={<button onClick={() => { setSearch(""); setSubjectFilter(""); }} className="btn-ghost">Limpar filtros</button>}
        />
      ) : (
        <div className="space-y-10">
          {groups.map((group) => (
            <section key={group.key}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: group.accent }} />
                  <h2 className="min-w-0 truncate font-display text-base font-bold text-ink">
                    {group.subjectName} <span className="text-ink-faint">·</span> {group.moduleName}
                  </h2>
                  <Badge tone="neutral">{group.notes.length}</Badge>
                </div>
                <Link href={`/modulos/${group.moduleId}`} className="inline-flex shrink-0 items-center gap-1 text-xs text-ink-muted transition hover:text-brand-200">
                  Ver módulo <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {group.notes.map((note) => (
                  <Card key={note.id} className="flex flex-col p-5">
                    <div className="flex items-center justify-between gap-2">
                      {note.positionSec !== null ? (
                        <Badge tone="brand"><Clock3 className="h-3 w-3" /> {formatTime(note.positionSec)}</Badge>
                      ) : <Badge tone="neutral">Sem horário</Badge>}
                      <span className="text-[10px] text-ink-faint">
                        {new Date(note.createdAt).toLocaleDateString("pt-BR")}
                      </span>
                    </div>
                    <Link href={`/assistir/${note.lesson.id}`} className="group mt-3 flex items-start gap-2">
                      <span className="mt-0.5 shrink-0 rounded-md bg-brand-500/10 px-1.5 py-0.5 text-[10px] font-bold text-brand-200">
                        Aula {note.lesson.position + 1}
                      </span>
                      <h3 className="min-w-0 flex-1 text-sm font-semibold leading-snug text-ink transition group-hover:text-brand-200">{note.lesson.title}</h3>
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-ink-faint transition group-hover:text-brand-200" />
                    </Link>
                    <p className="mt-3 flex-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-muted">
                      {note.content || "Anotação apenas em desenho."}
                    </p>
                    {note.drawing && (
                      <img
                        src={note.drawing}
                        alt={`Desenho da anotação na aula ${note.lesson.title}`}
                        className="mt-3 max-h-40 w-full rounded-xl border border-surface-border bg-[#0c0e14] object-contain"
                      />
                    )}
                  </Card>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
