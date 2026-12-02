"use client";

import { Printer } from "lucide-react";
import type { ModuleDetailResponse } from "@/lib/study-hub/types";
import { MathFormula, MathInline, MathText, MathValue } from "@/components/study-material/math-text";
import type { SummaryTopic } from "@/lib/ai/material-schema";
import { formatTime } from "@/lib/client/api";

function PrintTopic({ topic, depth = 0 }: { topic: SummaryTopic; depth?: number }) {
  return (
    <div className={depth === 0 ? "mt-5" : "mt-3"}>
      <h3 className={depth === 0 ? "text-base font-bold" : "text-sm font-semibold"}>
        <MathText text={topic.title} />
      </h3>
      <MathText text={topic.explanation} className="mt-1 block text-sm leading-relaxed" />
      {topic.keyIdea && (
        <p className="mt-1 text-xs italic text-slate-600">
          Ideia central: <MathText text={topic.keyIdea} />
        </p>
      )}
      {topic.characteristics.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-xs">
          {topic.characteristics.map((item, index) => <li key={index}><MathText text={item} /></li>)}
        </ul>
      )}
      {topic.examples.length > 0 && (
        <div className="mt-1 text-xs">
          <span className="font-semibold">Exemplos: </span>
          {topic.examples.map((item, index) => <span key={index}><MathText text={item.description} />{index < topic.examples.length - 1 ? "; " : "."}</span>)}
        </div>
      )}
      {topic.children.map((child) => <PrintTopic key={child.id} topic={child} depth={depth + 1} />)}
    </div>
  );
}

export function ModulePrintView({
  data,
  section,
}: {
  data: ModuleDetailResponse;
  section: "summary" | "formulas" | "review";
}) {
  const material = data.consolidation.material;
  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-8 print:p-0">
      <div className="mb-3 flex justify-end print:hidden">
        <button type="button" onClick={() => window.print()} className="btn-primary inline-flex items-center gap-2">
          <Printer className="h-4 w-4" /> Imprimir ou salvar em PDF
        </button>
      </div>
      <article className="rounded-2xl border border-surface-border bg-white p-6 text-slate-900 shadow-xl sm:p-10 print:rounded-none print:border-0 print:p-0 print:shadow-none">
        <header className="border-b border-slate-200 pb-4">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">Luminn · Central de Estudos</p>
          <h1 className="mt-1 text-2xl font-extrabold">{data.module.name}</h1>
          <p className="text-sm text-slate-600">{data.module.subject.name}</p>
          <p className="mt-2 text-[11px] text-slate-500">
            {section === "summary" ? "Apostila geral" : section === "formulas" ? "Banco de fórmulas" : "Revisão geral"} ·{" "}
            {data.stats.processedLessons} de {data.stats.totalLessons} aulas com material
            {data.consolidation.partial ? " · consolidação parcial" : ""}
          </p>
        </header>

        {!material ? (
          <p className="mt-6 text-sm text-slate-600">Este módulo ainda não possui consolidação.</p>
        ) : section === "summary" ? (
          <section>
            <MathText text={material.summary.overview} className="mt-4 block text-sm leading-relaxed" />
            {material.summary.topics.map((topic) => <PrintTopic key={topic.id} topic={topic} />)}
          </section>
        ) : section === "formulas" ? (
          <section className="mt-5 space-y-5">
            {material.formulas.length === 0 && <p className="text-sm text-slate-600">Nenhuma fórmula consolidada.</p>}
            {material.formulas.map((formula, index) => (
              <div key={formula.id} className="break-inside-avoid border-b border-slate-200 pb-4 last:border-0">
                <h3 className="text-sm font-bold">
                  {index + 1}. <MathText text={formula.name} />
                </h3>
                <MathFormula expression={formula.expression} className="mt-1 bg-slate-100 text-slate-900" />
                {formula.variables.length > 0 && (
                  <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-slate-600">
                    {formula.variables.map((variable, variableIndex) => (
                      <span key={`${variable.symbol}-${variableIndex}`}>
                        <MathInline value={variable.symbol} />: <MathText text={variable.meaning} />
                        {variable.unit ? <> (<MathValue value={variable.unit} />)</> : null}
                      </span>
                    ))}
                  </p>
                )}
                {formula.whenToUse && <p className="mt-1 text-xs"><strong>Quando usar:</strong> <MathText text={formula.whenToUse} /></p>}
                {formula.lessonExample && <p className="mt-1 text-xs"><strong>Exemplo:</strong> <MathText text={formula.lessonExample} /></p>}
                {formula.source && (
                  <p className="mt-1 text-[10px] text-slate-500">Origem: {formula.source.lessonTitle}{formula.time ? ` · ${formatTime(formula.time.startSec)}` : ""}</p>
                )}
              </div>
            ))}
          </section>
        ) : (
          <section className="mt-5 grid gap-4 sm:grid-cols-2">
            <PrintReview title="Principais assuntos" items={material.review.keyPoints} />
            <PrintReview title="Conceitos indispensáveis" items={material.review.mustKnowConcepts} />
            <PrintReview title="Fórmulas essenciais" items={material.review.essentialFormulas} />
            <PrintReview title="Relações entre conteúdos" items={material.review.relations} />
            {material.review.finalSynthesis && (
              <div className="sm:col-span-2 rounded-lg border border-slate-200 p-3">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Síntese final</p>
                <MathText text={material.review.finalSynthesis} className="mt-1 block text-sm" />
              </div>
            )}
          </section>
        )}

        {(data.consolidation.partial || data.consolidation.warnings.length > 0) && (
          <footer className="mt-8 border-t border-slate-200 pt-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Observações</p>
            <ul className="mt-1 list-disc pl-4 text-[10px] text-slate-600">
              {data.consolidation.warnings.slice(0, 8).map((warning, index) => (
                <li key={index}><MathText text={warning} /></li>
              ))}
            </ul>
          </footer>
        )}
      </article>
    </div>
  );
}

function PrintReview({ title, items }: { title: string; items: { id: string; text: string }[] }) {
  if (!items.length) return null;
  return (
    <div className="break-inside-avoid rounded-lg border border-slate-200 p-3">
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">{title}</p>
      <ul className="mt-1 list-disc pl-4 text-xs">
        {items.map((item) => <li key={item.id}><MathText text={item.text} /></li>)}
      </ul>
    </div>
  );
}
