"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, FolderOpen, Play, Search, SearchX } from "lucide-react";
import { apiFetch, ApiRequestError, formatTime } from "@/lib/client/api";
import { Badge, Card, EmptyState, Input, SectionHeading } from "./ui";

type Results = {
  lessons: { id: string; title: string; moduleName: string; subjectName: string; subjectAccent: string; durationSec: number | null }[];
  modules: { id: string; name: string; subjectName: string; lessonCount: number; exampleCount?: number }[];
  subjects: { id: string; name: string; slug: string; accent: string }[];
};

const empty: Results = { lessons: [], modules: [], subjects: [] };

export function SearchView({ initialQuery }: { initialQuery: string }) {
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<Results>(empty);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults(empty);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const data = await apiFetch<Results>(`/api/search?q=${encodeURIComponent(query.trim())}`);
        if (!cancelled) { setResults(data); setError(""); }
      } catch (err) {
        if (!cancelled) setError(err instanceof ApiRequestError ? err.message : "Falha na busca.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query]);

  const hasResults = results.lessons.length + results.modules.length + results.subjects.length > 0;

  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow mb-3">Biblioteca</p>
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Buscar</h1>
        <p className="mt-3 text-sm text-ink-muted">Encontre aulas, módulos e matérias pelo nome.</p>
      </header>

      <div className="relative max-w-2xl">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-faint" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Digite ao menos 2 caracteres…" className="py-4 pl-12 text-base" autoFocus />
      </div>

      {error && <p className="text-sm text-red-300">{error}</p>}

      {query.trim().length < 2 ? (
        <EmptyState icon={<Search className="h-8 w-8" />} title="Comece a buscar" description="Digite o nome de uma aula, módulo ou matéria." />
      ) : loading ? (
        <div className="grid gap-3 sm:grid-cols-2"><div className="skeleton h-24" /><div className="skeleton h-24" /><div className="skeleton h-24" /></div>
      ) : !hasResults ? (
        <EmptyState icon={<SearchX className="h-8 w-8" />} title="Nenhum resultado" description={`Não encontramos conteúdo para “${query}”.`} />
      ) : (
        <div className="space-y-9">
          {results.lessons.length > 0 && (
            <section>
              <SectionHeading title={`Aulas (${results.lessons.length})`} />
              <div className="grid gap-3 sm:grid-cols-2">
                {results.lessons.map((lesson) => (
                  <Link key={lesson.id} href={`/assistir/${lesson.id}`} className="card card-hover flex items-center gap-4 p-4">
                    <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-500/10"><Play className="h-4 w-4 fill-current text-brand-300" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{lesson.title}</span>
                      <span className="block truncate text-xs text-ink-muted">{lesson.subjectName} · {lesson.moduleName}</span>
                    </span>
                    <span className="text-[11px] text-ink-faint">{formatTime(lesson.durationSec)}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}
          {results.modules.length > 0 && (
            <section>
              <SectionHeading title={`Módulos (${results.modules.length})`} />
              <Card className="divide-y divide-surface-border">
                {results.modules.map((module) => (
                  <Link key={module.id} href={`/modulos/${module.id}`} className="flex items-center gap-4 px-4 py-3.5 transition hover:bg-white/5">
                    <FolderOpen className="h-5 w-5 text-aqua-300" />
                    <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{module.name}</span><span className="text-xs text-ink-muted">{module.subjectName}</span></span>
                    <Badge tone="neutral">{module.lessonCount} aulas</Badge>
                    {module.exampleCount ? <Badge tone="neutral">{module.exampleCount} ex.</Badge> : null}
                  </Link>
                ))}
              </Card>
            </section>
          )}
          {results.subjects.length > 0 && (
            <section>
              <SectionHeading title={`Matérias (${results.subjects.length})`} />
              <div className="flex flex-wrap gap-3">
                {results.subjects.map((subject) => (
                  <Link key={subject.id} href={`/materias/${subject.slug}`} className="card card-hover flex items-center gap-3 px-5 py-4">
                    <span className="h-3 w-3 rounded-full" style={{ background: subject.accent }} />
                    <BookOpen className="h-4 w-4 text-ink-muted" />
                    <span className="font-semibold">{subject.name}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
