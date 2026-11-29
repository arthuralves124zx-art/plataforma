import { prisma } from "../src/lib/db";
import { enqueueImport, kickWorker } from "../src/lib/importer/worker";

/**
 * Importa os PDFs de apoio de todos os tópicos (ou de um filtro).
 * Uso: npx tsx scripts/import-pdfs.ts [idOuNomeDoTopico]
 */
async function main() {
  const filter = process.argv[2]?.trim();
  const topics = await prisma.telegramTopic.findMany({ orderBy: { name: "asc" } });
  const selected = filter
    ? topics.filter((topic) => topic.id === filter || topic.name.toUpperCase().includes(filter.toUpperCase()))
    : topics;
  if (!selected.length) throw new Error(`Nenhum tópico encontrado para "${filter ?? ""}".`);

  const active = await prisma.importJob.findMany({
    where: { kind: "pdf", status: { in: ["queued", "running"] } },
    select: { telegramTopicId: true },
  });
  const activeTopics = new Set(active.map((job) => job.telegramTopicId));
  const jobIds: string[] = [];
  for (const topic of selected) {
    if (activeTopics.has(topic.id)) continue;
    const job = await enqueueImport({ topicId: topic.id, kind: "pdf", label: `${topic.name} · PDFs` });
    jobIds.push(job.id);
  }
  if (!jobIds.length) throw new Error("Nenhum módulo novo para importar (já existe fila ativa).");
  kickWorker();

  let lastLog = 0;
  while (true) {
    const rows = await prisma.importJob.findMany({
      where: { id: { in: jobIds } },
      select: { status: true, total: true, processed: true, failed: true, error: true },
    });
    const active = rows.filter((row) => ["queued", "running"].includes(row.status)).length;
    const done = rows.filter((row) => row.status === "completed").length;
    const failed = rows.filter((row) => row.status === "failed").length;
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    const processed = rows.reduce((sum, row) => sum + row.processed, 0);
    const now = Date.now();
    if (now - lastLog > 15_000 || !active) {
      console.log(JSON.stringify({ jobs: rows.length, ativos: active, concluidos: done, falhas: failed, processados: processed, total }));
      lastLog = now;
    }
    if (!active) break;
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }

  const [files, size, errors] = await Promise.all([
    prisma.moduleFile.count(),
    prisma.moduleFile.aggregate({ _sum: { sizeBytes: true } }),
    prisma.importJob.findMany({
      where: { id: { in: jobIds }, status: "failed" },
      select: { label: true, error: true },
    }),
  ]);
  console.log(JSON.stringify({
    resultados: { concluidos: jobIds.length - errors.length, falhas: errors.length },
    arquivosNoBanco: files,
    bytes: size._sum.sizeBytes?.toString() ?? "0",
    erros: errors,
  }, null, 2));
  if (errors.length) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
