"use client";

import { useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Layers,
  Lightbulb,
  RotateCcw,
  Shuffle,
  Sigma,
  Sparkles,
  Target,
  TriangleAlert,
} from "lucide-react";
import { cn } from "@/lib/cn";
import type {
  Provenance,
  StudyConcept,
  StudyExamPoint,
  StudyFlashcard,
  StudyFormula,
  StudyReview,
  StudySummary,
  SummaryTopic,
  TimeRef,
} from "@/lib/ai/material-schema";
import { EXAM_CATEGORY_LABEL, EMPHASIS_LABEL } from "./material-types";
import { MathFormula, MathInline, MathText, MathValue } from "./math-text";
import { ProvenanceBadge, SeekButton } from "./seek-button";
import { FavoriteStar, SourceBadge } from "./study-actions";

type Seek = (seconds: number) => void;
type SeekLesson = (lessonId: string, seconds: number) => void;

export type FavoritePayload = {
  kind: string;
  id: string;
  label: string;
  lessonId?: string;
  startSec?: number;
};

export type HubExtras = {
  onSeekLesson?: SeekLesson;
  isFavorite?: (kind: string, id: string) => boolean;
  onToggleFavorite?: (item: FavoritePayload) => void;
};

function itemSeek(
  onSeek: Seek,
  onSeekLesson: SeekLesson | undefined,
  source: { lessonId: string } | null | undefined,
): Seek {
  return source && onSeekLesson ? (seconds) => onSeekLesson(source.lessonId, seconds) : onSeek;
}

function SectionShell({
  icon,
  title,
  description,
  action,
  children,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-ink">
            {icon}
            {title}
          </h3>
          {description && <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-muted">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function BulletList({ items, tone = "brand" }: { items: string[]; tone?: "brand" | "aqua" | "amber" }) {
  if (!items.length) return null;
  const color = tone === "aqua" ? "bg-aqua-400" : tone === "amber" ? "bg-amber-400" : "bg-brand-400";
  return (
    <ul className="space-y-1.5">
      {items.map((item, index) => (
        <li key={`${index}-${item.slice(0, 24)}`} className="flex items-start gap-2 text-xs leading-relaxed text-ink">
          <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", color)} />
          <MathText text={item} />
        </li>
      ))}
    </ul>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-faint">{label}</p>
      {children}
    </div>
  );
}

function ProvenanceNote({ provenance, text, title }: { provenance: Provenance; text: string; title: string }) {
  if (!text.trim()) return null;
  const isExam = provenance === "exam_complement";
  return (
    <div
      className={cn(
        "rounded-xl border px-3 py-2.5",
        isExam ? "border-amber-500/25 bg-amber-500/[0.06]" : "border-brand-500/20 bg-brand-500/[0.05]",
      )}
    >
      <p className={cn("mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider", isExam ? "text-amber-300" : "text-brand-200")}>
        {isExam ? <TriangleAlert className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />}
        {title}
      </p>
      <MathText text={text} className="text-xs leading-relaxed text-ink-muted" />
    </div>
  );
}

function ExampleList({
  examples,
  onSeek,
}: {
  examples: { description: string; provenance: Provenance; time: TimeRef | null }[];
  onSeek: Seek;
}) {
  if (!examples.length) return null;
  return (
    <div className="space-y-2">
      {examples.map((example, index) => (
        <div
          key={`${index}-${example.description.slice(0, 24)}`}
          className="rounded-xl border border-surface-border bg-canvas/40 p-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <ProvenanceBadge provenance={example.provenance} />
            <SeekButton time={example.time} onSeek={onSeek} label="Ver exemplo" compact />
          </div>
          <MathText text={example.description} className="mt-2 block text-xs leading-relaxed text-ink-muted" />
        </div>
      ))}
    </div>
  );
}

function RelationsList({
  relations,
  onSeek,
}: {
  relations: { term: string; description: string; time: TimeRef | null }[];
  onSeek: Seek;
}) {
  if (!relations.length) return null;
  return (
    <ul className="space-y-1.5">
      {relations.map((relation, index) => (
        <li key={`${index}-${relation.term.slice(0, 24)}`} className="flex flex-wrap items-start gap-2 text-xs leading-relaxed text-ink">
          <ArrowRight className="mt-0.5 h-3 w-3 shrink-0 text-brand-300" />
          <span>
            <strong className="font-semibold text-brand-200"><MathText text={relation.term} /></strong>
            {relation.description ? <span className="text-ink-muted"> — <MathText text={relation.description} /></span> : null}
          </span>
          <SeekButton time={relation.time} onSeek={onSeek} compact />
        </li>
      ))}
    </ul>
  );
}

function TopicBlock({
  topic,
  depth,
  onSeek,
  extras,
}: {
  topic: SummaryTopic;
  depth: number;
  onSeek: Seek;
  extras: HubExtras;
}) {
  const seek = itemSeek(onSeek, extras.onSeekLesson, topic.source);
  const favoriteKind = "topic";
  return (
    <article
      id={`material-topic-${topic.id}`}
      className={cn(
        "scroll-mt-24 rounded-2xl border border-surface-border bg-surface/50 p-4",
        depth === 0 ? "border-l-2 border-l-brand-500/70" : "border-l-2 border-l-brand-500/30",
      )}
    >
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <span
            className={cn(
              "mt-0.5 grid shrink-0 place-items-center rounded-md text-[10px] font-bold",
              depth === 0 ? "h-6 min-w-6 bg-brand-500/15 px-1.5 text-brand-200" : "h-5 min-w-5 bg-white/5 px-1 text-ink-muted",
            )}
          >
            {depth === 0 ? <BookOpen className="h-3.5 w-3.5" /> : "•"}
          </span>
          <h4 className={cn("font-display font-bold", depth === 0 ? "text-sm text-ink" : "text-xs text-ink")}>
            <MathText text={topic.title} />
          </h4>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {topic.source && <SourceBadge source={topic.source} compact />}
          <ProvenanceBadge provenance={topic.provenance} />
          <SeekButton time={topic.time} onSeek={seek} />
          <FavoriteStar
            active={extras.isFavorite?.(favoriteKind, topic.id)}
            onClick={extras.onToggleFavorite
              ? () => extras.onToggleFavorite!({
                  kind: favoriteKind,
                  id: topic.id,
                  label: topic.title,
                  lessonId: topic.source?.lessonId,
                  startSec: topic.time?.startSec,
                })
              : undefined}
          />
        </div>
      </div>

      <MathText text={topic.explanation} className="block text-sm leading-relaxed text-ink" />

      {topic.keyIdea && (
        <div className="mt-3 rounded-xl border border-brand-500/25 bg-brand-500/[0.07] px-3 py-2.5">
          <p className="text-[10px] font-bold uppercase tracking-wider text-brand-300">Ideia central</p>
          <MathText text={topic.keyIdea} className="mt-1 block text-xs font-medium leading-relaxed text-brand-100" />
        </div>
      )}

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {topic.characteristics.length > 0 && (
          <Field label="Características">
            <BulletList items={topic.characteristics} />
          </Field>
        )}
        {topic.classifications.length > 0 && (
          <Field label="Classificações">
            <BulletList items={topic.classifications} tone="aqua" />
          </Field>
        )}
        {topic.rules.length > 0 && (
          <Field label="Regras importantes">
            <BulletList items={topic.rules} tone="amber" />
          </Field>
        )}
        {topic.applications.length > 0 && (
          <Field label="Aplicações">
            <BulletList items={topic.applications} />
          </Field>
        )}
      </div>

      {topic.examples.length > 0 && (
        <div className="mt-3">
          <Field label="Exemplos">
            <ExampleList examples={topic.examples} onSeek={seek} />
          </Field>
        </div>
      )}

      {topic.relations.length > 0 && (
        <div className="mt-3">
          <Field label="Relações com outros conteúdos">
            <RelationsList relations={topic.relations} onSeek={seek} />
          </Field>
        </div>
      )}

      {topic.children.length > 0 && (
        <div className="mt-4 space-y-3 border-l border-surface-border pl-3">
          {topic.children.map((child) => (
            <TopicBlock key={child.id} topic={child} depth={depth + 1} onSeek={onSeek} extras={extras} />
          ))}
        </div>
      )}
    </article>
  );
}

export function SummaryView({
  summary,
  onSeek,
  onSeekLesson,
  isFavorite,
  onToggleFavorite,
}: {
  summary: StudySummary;
  onSeek: Seek;
} & HubExtras) {
  return (
    <SectionShell
      icon={<BookOpen className="h-4 w-4 text-brand-300" />}
      title="Resumo completo"
      description="A aula organizada em tópicos e subtópicos, com explicações para estudar sem reassistir."
    >
      <div className="rounded-2xl border border-brand-500/20 bg-brand-500/[0.05] p-4">
        <MathText text={summary.overview} className="block text-sm leading-relaxed text-ink" />
      </div>
      {summary.topics.length === 0 ? (
        <p className="text-xs text-ink-muted">O resumo estruturado não foi retornado para esta aula.</p>
      ) : (
        <div className="space-y-3">
          {summary.topics.map((topic) => (
            <TopicBlock
              key={topic.id}
              topic={topic}
              depth={0}
              onSeek={onSeek}
              extras={{ onSeekLesson, isFavorite, onToggleFavorite }}
            />
          ))}
        </div>
      )}
    </SectionShell>
  );
}

export function ConceptsView({
  concepts,
  onSeek,
  onSeekLesson,
  isFavorite,
  onToggleFavorite,
}: {
  concepts: StudyConcept[];
  onSeek: Seek;
} & HubExtras) {
  return (
    <SectionShell
      icon={<Lightbulb className="h-4 w-4 text-aqua-300" />}
      title="Conceitos"
      description="Definições e explicações didáticas. O que veio da aula aparece separado das complementações da IA."
    >
      {concepts.length === 0 ? (
        <p className="text-xs text-ink-muted">Nenhum conceito destacado nesta aula.</p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {concepts.map((concept) => {
            const seek = itemSeek(onSeek, onSeekLesson, concept.source);
            return (
            <article
              key={concept.id}
              id={`material-concept-${concept.id}`}
              className="scroll-mt-24 rounded-2xl border border-surface-border bg-surface/50 p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h4 className="font-display text-sm font-bold text-aqua-200"><MathText text={concept.term} /></h4>
                <div className="flex flex-wrap items-center gap-1.5">
                  {concept.source && <SourceBadge source={concept.source} compact />}
                  <ProvenanceBadge provenance={concept.provenance} />
                  <SeekButton time={concept.time} onSeek={seek} />
                  <FavoriteStar
                    active={isFavorite?.("concept", concept.id)}
                    onClick={onToggleFavorite
                      ? () => onToggleFavorite({
                          kind: "concept",
                          id: concept.id,
                          label: concept.term,
                          lessonId: concept.source?.lessonId,
                          startSec: concept.time?.startSec,
                        })
                      : undefined}
                  />
                </div>
              </div>
              <p className="mt-2 text-[10px] font-bold uppercase tracking-wider text-ink-faint">Definição</p>
              <MathText text={concept.definition} className="mt-1 block text-xs leading-relaxed text-ink" />
              {concept.explanation && (
                <>
                  <p className="mt-3 text-[10px] font-bold uppercase tracking-wider text-ink-faint">Explicação didática</p>
                  <MathText text={concept.explanation} className="mt-1 block text-xs leading-relaxed text-ink-muted" />
                </>
              )}
              {concept.characteristics.length > 0 && (
                <div className="mt-3">
                  <Field label="Características">
                    <BulletList items={concept.characteristics} />
                  </Field>
                </div>
              )}
              {concept.classifications.length > 0 && (
                <div className="mt-3">
                  <Field label="Classificações">
                    <BulletList items={concept.classifications} tone="aqua" />
                  </Field>
                </div>
              )}
              {concept.examples.length > 0 && (
                <div className="mt-3">
                  <Field label="Exemplos">
                    <ExampleList examples={concept.examples} onSeek={seek} />
                  </Field>
                </div>
              )}
              {concept.relations.length > 0 && (
                <div className="mt-3">
                  <Field label="Relações">
                    <RelationsList relations={concept.relations} onSeek={seek} />
                  </Field>
                </div>
              )}
              <div className="mt-3 space-y-2">
                <ProvenanceNote provenance="ai_complement" text={concept.complement} title="Complemento didático da IA" />
                <ProvenanceNote provenance="exam_complement" text={concept.examComplement} title="Complemento para provas" />
              </div>
            </article>
            );
          })}
        </div>
      )}
    </SectionShell>
  );
}

export function FormulasView({
  formulas,
  onSeek,
  onSeekLesson,
  isFavorite,
  onToggleFavorite,
}: {
  formulas: StudyFormula[];
  onSeek: Seek;
} & HubExtras) {
  return (
    <SectionShell
      icon={<Sigma className="h-4 w-4 text-aqua-300" />}
      title="Fórmulas"
      description="Fórmulas identificadas na aula, com variáveis, aplicação, unidades, exemplo e interpretação."
    >
      {formulas.length === 0 ? (
        <p className="text-xs text-ink-muted">Nenhuma fórmula identificada nesta aula.</p>
      ) : (
        <div className="space-y-3">
          {formulas.map((formula) => {
            const seek = itemSeek(onSeek, onSeekLesson, formula.source);
            return (
            <article
              key={formula.id}
              id={`material-formula-${formula.id}`}
              className="scroll-mt-24 rounded-2xl border border-surface-border bg-surface/50 p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h4 className="font-display text-sm font-bold text-ink"><MathText text={formula.name} /></h4>
                <div className="flex flex-wrap items-center gap-1.5">
                  {formula.source && <SourceBadge source={formula.source} compact />}
                  <ProvenanceBadge provenance={formula.provenance} />
                  <SeekButton time={formula.time} onSeek={seek} />
                  <FavoriteStar
                    active={isFavorite?.("formula", formula.id)}
                    onClick={onToggleFavorite
                      ? () => onToggleFavorite({
                          kind: "formula",
                          id: formula.id,
                          label: formula.name,
                          lessonId: formula.source?.lessonId,
                          startSec: formula.time?.startSec,
                        })
                      : undefined}
                  />
                </div>
              </div>

              <MathFormula expression={formula.expression} className="mt-3" />

              {formula.variables.length > 0 && (
                <div className="mt-3 overflow-x-auto">
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-faint">Significado das variáveis</p>
                  <table className="w-full min-w-[320px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-surface-border text-[10px] uppercase tracking-wider text-ink-faint">
                        <th className="py-1.5 pr-3 font-semibold">Símbolo</th>
                        <th className="py-1.5 pr-3 font-semibold">Significado</th>
                        <th className="py-1.5 font-semibold">Unidade</th>
                      </tr>
                    </thead>
                    <tbody>
                      {formula.variables.map((variable, index) => (
                        <tr key={`${variable.symbol}-${index}`} className="border-b border-surface-border/60 last:border-0">
                          <td className="py-1.5 pr-3 text-aqua-200"><MathInline value={variable.symbol} /></td>
                          <td className="py-1.5 pr-3 text-ink-muted"><MathText text={variable.meaning} /></td>
                          <td className="py-1.5 text-ink-muted">{variable.unit ? <MathValue value={variable.unit} /> : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {formula.whenToUse && (
                  <Field label="Quando utilizar">
                    <MathText text={formula.whenToUse} className="block text-xs leading-relaxed text-ink-muted" />
                  </Field>
                )}
                {formula.unitNotes && (
                  <Field label="Unidades de medida">
                    <MathText text={formula.unitNotes} className="block text-xs leading-relaxed text-ink-muted" />
                  </Field>
                )}
              </div>

              {formula.lessonExample && (
                <div className="mt-3">
                  <Field label="Exemplo da aula">
                    <MathText text={formula.lessonExample} className="block text-xs leading-relaxed text-ink-muted" />
                  </Field>
                </div>
              )}
              {formula.interpretation && (
                <div className="mt-3">
                  <Field label="Interpretação do resultado">
                    <MathText text={formula.interpretation} className="block text-xs leading-relaxed text-ink-muted" />
                  </Field>
                </div>
              )}
              {formula.derivation.length > 0 && (
                <div className="mt-3">
                  <Field label="Dedução / demonstração">
                    <ol className="space-y-1.5">
                      {formula.derivation.map((step, index) => (
                        <li key={`${index}-${step.slice(0, 24)}`} className="flex items-start gap-2 text-xs leading-relaxed text-ink-muted">
                          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-500/15 text-[10px] font-bold text-brand-200">
                            {index + 1}
                          </span>
                          <MathText text={step} />
                        </li>
                      ))}
                    </ol>
                  </Field>
                </div>
              )}
              <div className="mt-3 space-y-2">
                <ProvenanceNote provenance="ai_complement" text={formula.complement} title="Complemento didático da IA" />
                <ProvenanceNote provenance="exam_complement" text={formula.examComplement} title="Complemento para provas" />
              </div>
            </article>
            );
          })}
        </div>
      )}
    </SectionShell>
  );
}

const CATEGORY_ORDER = [
  "definicao",
  "formula",
  "regra",
  "classificacao",
  "diferenca",
  "excecao",
  "erro_comum",
  "enfase",
  "relacao",
  "outro",
];

export function ExamPointsView({
  points,
  onSeek,
  onSeekLesson,
  isFavorite,
  onToggleFavorite,
}: {
  points: StudyExamPoint[];
  onSeek: Seek;
} & HubExtras) {
  const grouped = useMemo(() => {
    const map = new Map<string, StudyExamPoint[]>();
    for (const point of points) {
      const group = map.get(point.category) ?? [];
      group.push(point);
      map.set(point.category, group);
    }
    return CATEGORY_ORDER.filter((category) => map.has(category)).map((category) => ({
      category,
      items: map.get(category) ?? [],
    }));
  }, [points]);

  return (
    <SectionShell
      icon={<Target className="h-4 w-4 text-amber-300" />}
      title="Pontos importantes para revisão"
      description="Conteúdos selecionados a partir da aula e da ênfase do professor. Não é uma previsão do que cairá na prova."
    >
      {points.length === 0 ? (
        <p className="text-xs text-ink-muted">Nenhum ponto de revisão destacado.</p>
      ) : (
        <div className="space-y-3">
          {grouped.map((group) => (
            <div key={group.category} className="rounded-2xl border border-surface-border bg-surface/50 p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-amber-200">
                  {EXAM_CATEGORY_LABEL[group.category] ?? "Revisão"}
                </h4>
                <span className="text-[10px] text-ink-faint">{group.items.length} item(ns)</span>
              </div>
              <ul className="space-y-2">
                {group.items.map((point) => {
                  const seek = itemSeek(onSeek, onSeekLesson, point.source);
                  return (
                  <li key={point.id} id={`material-exam_point-${point.id}`} className="scroll-mt-24 flex flex-wrap items-start gap-2 rounded-lg bg-canvas/40 px-3 py-2">
                    <span
                      className={cn(
                        "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
                        point.emphasis === "alta" ? "bg-amber-400" : point.emphasis === "media" ? "bg-brand-400" : "bg-ink-faint",
                      )}
                      title={EMPHASIS_LABEL[point.emphasis]}
                    />
                    <MathText text={point.text} className="min-w-0 flex-1 text-xs leading-relaxed text-ink" />
                    <div className="flex flex-wrap items-center gap-1.5">
                      {point.source && <SourceBadge source={point.source} compact />}
                      <ProvenanceBadge provenance={point.provenance} />
                      <SeekButton time={point.time} onSeek={seek} compact />
                      <FavoriteStar
                        active={isFavorite?.("exam_point", point.id)}
                        onClick={onToggleFavorite
                          ? () => onToggleFavorite({
                              kind: "exam_point",
                              id: point.id,
                              label: point.text.slice(0, 120),
                              lessonId: point.source?.lessonId,
                              startSec: point.time?.startSec,
                            })
                          : undefined}
                      />
                    </div>
                  </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </SectionShell>
  );
}

function ReviewList({
  title,
  items,
  onSeek,
  onSeekLesson,
  tone,
  isFavorite,
  onToggleFavorite,
}: {
  title: string;
  items: StudyReview["keyPoints"];
  onSeek: Seek;
  tone: "brand" | "aqua" | "amber";
  isFavorite?: (kind: string, id: string) => boolean;
  onToggleFavorite?: (item: FavoritePayload) => void;
} & Pick<HubExtras, "onSeekLesson">) {
  if (!items.length) return null;
  const border = tone === "aqua" ? "border-aqua-400/20" : tone === "amber" ? "border-amber-500/20" : "border-brand-500/20";
  return (
    <div className={cn("rounded-2xl border bg-surface/50 p-4", border)}>
      <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-muted">{title}</h4>
      <ul className="space-y-2">
        {items.map((item) => {
          const seek = itemSeek(onSeek, onSeekLesson, item.source);
          return (
          <li key={item.id} id={`material-review-${item.id}`} className="scroll-mt-24 flex flex-wrap items-start gap-2 text-xs leading-relaxed text-ink">
            <span className="min-w-0 flex-1">
              <MathText text={item.text} />
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {item.source && <SourceBadge source={item.source} compact />}
              <SeekButton time={item.time} onSeek={seek} compact />
              <FavoriteStar
                active={isFavorite?.("review", item.id)}
                onClick={onToggleFavorite
                  ? () => onToggleFavorite({
                      kind: "review",
                      id: item.id,
                      label: item.text.slice(0, 120),
                      lessonId: item.source?.lessonId,
                      startSec: item.time?.startSec,
                    })
                  : undefined}
              />
            </div>
          </li>
          );
        })}
      </ul>
    </div>
  );
}

export function ReviewView({
  review,
  onSeek,
  onSeekLesson,
  isFavorite,
  onToggleFavorite,
}: {
  review: StudyReview;
  onSeek: Seek;
} & HubExtras) {
  return (
    <SectionShell
      icon={<Layers className="h-4 w-4 text-brand-300" />}
      title="Revisão rápida"
      description="Uma versão compacta do essencial para revisar antes da prova."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <ReviewList title="Principais assuntos" items={review.keyPoints} onSeek={onSeek} onSeekLesson={onSeekLesson} tone="brand" isFavorite={isFavorite} onToggleFavorite={onToggleFavorite} />
        <ReviewList title="Conceitos indispensáveis" items={review.mustKnowConcepts} onSeek={onSeek} onSeekLesson={onSeekLesson} tone="aqua" isFavorite={isFavorite} onToggleFavorite={onToggleFavorite} />
        <ReviewList title="Fórmulas essenciais" items={review.essentialFormulas} onSeek={onSeek} onSeekLesson={onSeekLesson} tone="amber" isFavorite={isFavorite} onToggleFavorite={onToggleFavorite} />
        <ReviewList title="Relações entre conteúdos" items={review.relations} onSeek={onSeek} onSeekLesson={onSeekLesson} tone="brand" isFavorite={isFavorite} onToggleFavorite={onToggleFavorite} />
      </div>
      {review.finalSynthesis && (
        <div className="rounded-2xl border border-brand-500/30 bg-brand-gradient/[0.08] p-4">
          <p className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-brand-300">
            <Sparkles className="h-3 w-3" /> Síntese final
          </p>
          <MathText text={review.finalSynthesis} className="block text-sm leading-relaxed text-brand-100" />
        </div>
      )}
    </SectionShell>
  );
}

export function FlashcardsView({ cards, onSeek }: { cards: StudyFlashcard[]; onSeek: Seek }) {
  const [order, setOrder] = useState<number[]>(() => cards.map((_, index) => index));
  const [position, setPosition] = useState(0);
  const [flipped, setFlipped] = useState(false);

  const safeOrder = useMemo(() => {
    const valid = order.filter((index) => index >= 0 && index < cards.length);
    const missing = cards.map((_, index) => index).filter((index) => !valid.includes(index));
    return [...valid, ...missing];
  }, [cards, order]);

  if (!cards.length) {
    return (
      <SectionShell icon={<Layers className="h-4 w-4 text-brand-300" />} title="Flashcards">
        <p className="text-xs text-ink-muted">Nenhum flashcard gerado.</p>
      </SectionShell>
    );
  }

  const current = cards[safeOrder[Math.min(position, safeOrder.length - 1)]];
  const progress = ((position + 1) / cards.length) * 100;

  const go = (delta: number) => {
    setFlipped(false);
    setPosition((currentPosition) => {
      const next = currentPosition + delta;
      if (next < 0) return cards.length - 1;
      if (next >= cards.length) return 0;
      return next;
    });
  };

  const shuffle = () => {
    setOrder((currentOrder) => {
      const copy = [...currentOrder];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    });
    setPosition(0);
    setFlipped(false);
  };

  const reset = () => {
    setOrder(cards.map((_, index) => index));
    setPosition(0);
    setFlipped(false);
  };

  return (
    <SectionShell
      icon={<Layers className="h-4 w-4 text-brand-300" />}
      title="Flashcards"
      description="Perguntas e respostas para recuperação ativa. Toque no cartão para virar."
      action={
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={shuffle}
            className="inline-flex items-center gap-1 rounded-lg border border-surface-border px-2 py-1 text-[10px] font-semibold text-ink-muted transition hover:border-brand-500/30 hover:text-ink"
          >
            <Shuffle className="h-3 w-3" /> Embaralhar
          </button>
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1 rounded-lg border border-surface-border px-2 py-1 text-[10px] font-semibold text-ink-muted transition hover:border-brand-500/30 hover:text-ink"
          >
            <RotateCcw className="h-3 w-3" /> Reiniciar
          </button>
        </div>
      }
    >
      <div
        className="space-y-3"
        tabIndex={0}
        onKeyDown={(event) => {
          if ((event.target as HTMLElement).closest("button")) return;
          if (event.key === "ArrowRight") go(1);
          else if (event.key === "ArrowLeft") go(-1);
          else if (event.key === " " || event.key === "Enter") {
            event.preventDefault();
            setFlipped((value) => !value);
          }
        }}
        aria-label="Baralho de flashcards. Use as setas para navegar e espaço para virar."
      >
        <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
          <span>
            Cartão {position + 1} de {cards.length}
          </span>
          <span>{Math.round(progress)}%</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/8">
          <div className="h-full rounded-full bg-brand-gradient transition-all duration-300" style={{ width: `${progress}%` }} />
        </div>

        <div
          className={cn(
            "flex min-h-52 w-full flex-col items-stretch rounded-2xl border p-5 text-left transition-all duration-200",
            flipped
              ? "border-aqua-400/35 bg-aqua-400/[0.06] shadow-[0_18px_50px_-30px_rgba(34,211,238,.55)]"
              : "border-surface-border bg-surface/60 hover:border-brand-500/35",
          )}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-ink-faint">
              {flipped ? "Resposta" : "Pergunta"}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <ProvenanceBadge provenance={current.provenance} />
              <SeekButton time={current.time} onSeek={onSeek} compact label="Ouça" />
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFlipped((value) => !value)}
            className="flex flex-1 flex-col items-stretch text-left"
            aria-expanded={flipped}
            aria-label={flipped ? "Ver a pergunta do cartão" : "Revelar a resposta do cartão"}
          >
            <MathText
              text={flipped ? current.back : current.front}
              className={cn("block flex-1 leading-relaxed", flipped ? "text-sm text-ink" : "font-display text-base font-semibold text-ink")}
            />
            {!flipped && current.hint && (
              <p className="mt-3 text-[11px] italic leading-relaxed text-ink-faint">
                Dica: <MathText text={current.hint} />
              </p>
            )}
            <p className={cn("mt-4 text-[10px] font-semibold uppercase tracking-wider", flipped ? "text-aqua-300" : "text-ink-faint")}>
              {flipped ? "Clique para ver a pergunta" : "Clique para revelar a resposta"}
            </p>
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => go(-1)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-surface-border px-3 py-2 text-xs font-semibold text-ink-muted transition hover:border-brand-500/35 hover:text-ink"
          >
            <ChevronLeft className="h-4 w-4" /> Anterior
          </button>
          <button
            type="button"
            onClick={() => setFlipped((value) => !value)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-brand-500/30 bg-brand-500/10 px-3 py-2 text-xs font-semibold text-brand-200 transition hover:bg-brand-500/20"
          >
            Virar cartão
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-surface-border px-3 py-2 text-xs font-semibold text-ink-muted transition hover:border-brand-500/35 hover:text-ink"
          >
            Próximo <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        {current.tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {current.tags.map((tag) => (
              <span key={tag} className="rounded-full border border-surface-border bg-white/5 px-2 py-0.5 text-[10px] text-ink-faint">
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>
    </SectionShell>
  );
}
