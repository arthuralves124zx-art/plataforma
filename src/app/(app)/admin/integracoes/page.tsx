import { prisma } from "@/lib/db";
import { AdminIntegrations } from "@/components/admin-integrations";

export const metadata = { title: "Integrações" };

export default async function AdminIntegrationsPage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string }> }) {
  const params = await searchParams;
  const [subjects, topics, jobs] = await Promise.all([
    prisma.subject.findMany({ orderBy: { sortOrder: "asc" }, include: { modules: { orderBy: { sortOrder: "asc" } } } }),
    prisma.telegramTopic.findMany({ orderBy: { createdAt: "desc" }, include: { subject: true, module: true } }),
    prisma.importJob.findMany({ orderBy: { createdAt: "desc" }, take: 30, include: { topic: true, items: { orderBy: { createdAt: "asc" } } } }),
  ]);
  return (
    <AdminIntegrations
      subjects={subjects.map((s) => ({ id: s.id, name: s.name, modules: s.modules.map((m) => ({ id: m.id, name: m.name })) }))}
      topics={topics.map((t) => ({ ...t, createdAt: t.createdAt.toISOString(), lastImportedAt: t.lastImportedAt?.toISOString() ?? null }))}
      jobs={jobs.map((j) => ({
        ...j,
        sizeBytes: undefined,
        createdAt: j.createdAt.toISOString(),
        startedAt: j.startedAt?.toISOString() ?? null,
        finishedAt: j.finishedAt?.toISOString() ?? null,
        items: j.items.map((i) => ({ ...i, sizeBytes: i.sizeBytes ? Number(i.sizeBytes) : null, createdAt: i.createdAt.toISOString(), updatedAt: i.updatedAt.toISOString() })),
      }))}
      notice={params.connected ? "Google Drive conectado com sucesso." : params.error ? "Falha na autorização do Google Drive. Tente novamente." : ""}
    />
  );
}
