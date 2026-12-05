import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight, Sparkles } from "lucide-react";
import { Badge, Card, EmptyState } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { serializeActivitySummary } from "@/lib/questions/activities/serialize";
import type { ActivityDifficulty } from "@/lib/questions/activities/types";

export const metadata = { title: "Atividades geradas" };
export const dynamic = "force-dynamic";

const DIFFICULTY_LABEL: Record<ActivityDifficulty, string> = {
  facil: "Fácil",
  medio: "Médio",
  dificil: "Difícil",
  misto: "Misto",
};

export default async function GeneratedActivitiesPage() {
  const user = await currentUser();
  if (!user) redirect("/login");

  const rows = await prisma.questionActivity.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      subject: { select: { id: true, name: true, accent: true } },
      topic: { select: { id: true, name: true } },
      _count: { select: { items: true } },
    },
  });
  const activities = rows.map(serializeActivitySummary);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow mb-2">Central de Estudos</p>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">Atividades geradas</h1>
          <p className="mt-2 max-w-2xl text-sm text-ink-muted">
            Consulte as atividades personalizadas criadas por IA, retome as que ficaram em andamento e revise seus resultados.
          </p>
        </div>
        <Link
          href="/estudos"
          className="inline-flex items-center gap-2 rounded-xl border border-surface-border bg-surface/60 px-3 py-2 text-xs font-semibold text-ink-muted transition hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" /> Voltar à Central
        </Link>
      </div>

      {activities.length === 0 ? (
        <EmptyState
          icon={<Sparkles className="h-8 w-8" />}
          title="Nenhuma atividade gerada ainda"
          description="Volte à Central de Estudos e peça à IA uma atividade personalizada por matéria, assunto e dificuldade."
          action={
            <Link href="/estudos" className="text-sm font-semibold text-brand-300 hover:underline">
              Gerar minha primeira atividade
            </Link>
          }
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {activities.map((activity) => {
            const done = activity.status === "completed";
            return (
              <Link key={activity.id} href={`/estudos/atividades/${activity.id}`} className="group">
                <Card className="flex h-full flex-col gap-3 p-5 transition group-hover:border-white/20">
                  <div className="flex items-start gap-2">
                    <span
                      className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ background: activity.subject.accent ?? "#8b70ff" }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] text-ink-faint">{activity.subject.name}</p>
                      <p className="truncate text-sm font-bold">
                        {activity.kind === "module_review"
                          ? activity.title ?? "Fechamento de módulo"
                          : activity.topic?.name ?? "Assuntos variados"}
                      </p>
                    </div>
                    <Badge tone={done ? "green" : "brand"}>{done ? `${activity.scorePercent}%` : "Em andamento"}</Badge>
                  </div>

                  <p className="text-[11px] text-ink-muted">
                    {DIFFICULTY_LABEL[activity.difficulty]} · {activity.questionCount} questão(ões) ·{" "}
                    {done ? `${activity.correctCount} acerto(s)` : `${activity.answeredCount} respondida(s)`}
                  </p>

                  <div className="mt-auto flex items-center justify-between text-[10px] text-ink-faint">
                    <span>{new Date(activity.createdAt).toLocaleDateString("pt-BR")}</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-brand-300 transition group-hover:gap-2">
                      {done ? "Ver resultado" : "Continuar"} <ArrowRight className="h-3 w-3" />
                    </span>
                  </div>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
