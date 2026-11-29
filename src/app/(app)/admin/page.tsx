import Link from "next/link";
import { ArrowRight, BookOpen, FolderOpen, PlugZap, Users, Video } from "lucide-react";
import { prisma } from "@/lib/db";
import { Badge, Card, SectionHeading } from "@/components/ui";
import { telegramStatus } from "@/lib/telegram/client";
import { driveStatus } from "@/lib/storage/drive";

export const metadata = { title: "Administração" };

export default async function AdminHome() {
  const [subjects, modules, lessons, users, jobs] = await Promise.all([
    prisma.subject.count(), prisma.module.count(), prisma.lesson.count(), prisma.user.count(),
    prisma.importJob.findMany({ orderBy: { createdAt: "desc" }, take: 5 }),
  ]);
  const [tg, drive] = await Promise.all([
    telegramStatus().catch(() => ({ connected: false })),
    driveStatus().catch(() => ({ connected: false })),
  ]);

  const cards = [
    { label: "Matérias", value: subjects, icon: BookOpen, href: "/admin/conteudo" },
    { label: "Módulos", value: modules, icon: FolderOpen, href: "/admin/conteudo" },
    { label: "Aulas", value: lessons, icon: Video, href: "/admin/conteudo" },
    { label: "Usuários", value: users, icon: Users, href: "/admin/conteudo" },
  ];

  return (
    <div className="space-y-9">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <Link key={card.label} href={card.href} className="card card-hover p-5">
            <card.icon className="mb-4 h-5 w-5 text-brand-300" />
            <p className="font-display text-2xl font-bold">{card.value}</p>
            <p className="mt-1 text-xs text-ink-muted">{card.label}</p>
          </Link>
        ))}
      </div>

      <section>
        <SectionHeading eyebrow="Sistemas" title="Estado das integrações" description="Credenciais ficam cifradas no servidor e nunca são enviadas ao navegador." />
        <div className="grid gap-4 sm:grid-cols-2">
          <Link href="/admin/integracoes" className="card card-hover p-6">
            <div className="flex items-center justify-between"><h3 className="font-display text-lg font-bold">Telegram</h3><Badge tone={tg.connected ? "green" : "amber"}>{tg.connected ? "Conectado" : "Não conectado"}</Badge></div>
            <p className="mt-3 text-sm text-ink-muted">MTProto · contas autorizadas · tópicos e importação em segundo plano.</p>
            <p className="mt-5 flex items-center gap-1 text-xs font-semibold text-brand-300">Gerenciar <ArrowRight className="h-3.5 w-3.5" /></p>
          </Link>
          <Link href="/admin/integracoes" className="card card-hover p-6">
            <div className="flex items-center justify-between"><h3 className="font-display text-lg font-bold">Google Drive</h3><Badge tone={drive.connected ? "green" : "amber"}>{drive.connected ? "Conectado" : "Não conectado"}</Badge></div>
            <p className="mt-3 text-sm text-ink-muted">OAuth 2.0 · upload resumable · streaming seguro via backend.</p>
            <p className="mt-5 flex items-center gap-1 text-xs font-semibold text-brand-300">Gerenciar <ArrowRight className="h-3.5 w-3.5" /></p>
          </Link>
        </div>
      </section>

      <section>
        <SectionHeading eyebrow="Filas" title="Importações recentes" action={<Link href="/admin/integracoes" className="text-sm font-semibold text-brand-300">Ver todas</Link>} />
        <Card className="divide-y divide-surface-border">
          {jobs.length ? jobs.map((job) => (
            <div key={job.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 text-sm">
              <PlugZap className="h-4 w-4 text-ink-faint" />
              <span className="min-w-0 flex-1 truncate font-medium">{job.label}</span>
              <span className="text-xs text-ink-muted">{job.processed}/{job.total} · {job.failed} falhas</span>
              <Badge tone={job.status === "completed" ? "green" : job.status === "failed" ? "red" : job.status === "running" ? "aqua" : "neutral"}>{job.status}</Badge>
            </div>
          )) : <p className="px-4 py-10 text-center text-sm text-ink-muted">Nenhuma importação realizada ainda.</p>}
        </Card>
      </section>
    </div>
  );
}
