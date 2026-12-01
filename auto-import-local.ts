import { prisma } from "./src/lib/db";

const GROUP_IDS = ["3542055173", "3572238760", "3656826853", "3626513199", "3556658016"];
const MAX_ATTEMPTS = 3;
const POLL_MS = 60_000;
const MAX_RUNTIME_MS = 24 * 60 * 60 * 1000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const topics = await prisma.telegramTopic.findMany({
    where: { groupId: { in: GROUP_IDS } },
    include: { subject: true },
    orderBy: [{ subject: { sortOrder: "asc" } }, { topicId: "asc" }],
  });
  console.log("Topicos:", topics.length);

  for (const topic of topics) {
    const existing = await prisma.importJob.findFirst({
      where: { telegramTopicId: topic.id, status: { in: ["queued", "running", "completed"] } },
    });
    if (existing) continue;
    await prisma.importJob.create({
      data: {
        telegramTopicId: topic.id,
        label: `${topic.subject?.name ?? "?"} · ${topic.name}`,
        kind: "video",
        status: "queued",
        phase: "waiting",
      },
    });
    console.log("ENFILEIRADO:", topic.subject?.name, "/", topic.name);
  }

  const topicIds = topics.map((topic) => topic.id);
  const start = Date.now();
  let loops = 0;
  let retriedThisRound = false;

  while (Date.now() - start < MAX_RUNTIME_MS) {
    loops += 1;
    retriedThisRound = false;
    const jobs = await prisma.importJob.findMany({
      where: { telegramTopicId: { in: topicIds } },
      orderBy: { createdAt: "asc" },
    });
    const counts = jobs.reduce<Record<string, number>>((acc, job) => {
      acc[job.status] = (acc[job.status] ?? 0) + 1;
      return acc;
    }, {});

    const finished = jobs.filter((job) => ["completed", "failed", "cancelled"].includes(job.status));
    const doneBytes = jobs.filter((job) => job.status === "completed").length;

    for (const job of jobs) {
      if (job.status === "failed" && job.attempts < MAX_ATTEMPTS) {
        await prisma.importJob.update({
          where: { id: job.id },
          data: {
            status: "queued",
            phase: "waiting",
            error: null,
            cancelRequested: false,
            processed: 0,
            failed: 0,
            startedAt: null,
            finishedAt: null,
            attempts: { increment: 1 },
          },
        });
        retriedThisRound = true;
        console.log("RETRY:", job.label, "tentativa", job.attempts + 1, "|", String(job.error ?? "").slice(0, 100));
      }
      if (job.status === "completed" && job.attempts < MAX_ATTEMPTS) {
        const failedItems = await prisma.importItem.count({
          where: { jobId: job.id, status: "failed", error: { not: { startsWith: "SKIP:" } } },
        });
        if (failedItems > 0) {
          await prisma.importJob.update({
            where: { id: job.id },
            data: {
              status: "queued",
              phase: "waiting",
              error: null,
              processed: 0,
              failed: 0,
              startedAt: null,
              finishedAt: null,
              attempts: { increment: 1 },
            },
          });
          retriedThisRound = true;
          console.log("RETRY ITENS:", job.label, failedItems, "itens falharam");
        }
      }
    }

    const running = jobs.find((job) => job.status === "running");
    const statusText = Object.entries(counts).map(([key, value]) => `${key}=${value}`).join(" ");
    console.log(
      `[${new Date().toISOString().slice(11, 19)}] ${statusText} | concluidos=${doneBytes} | atual=${running?.label ?? "-"} | ${running?.phase ?? ""} ${running?.processed ?? 0}/${running?.total ?? 0}`,
    );

    if (finished.length === jobs.length && !retriedThisRound) {
      console.log("PROCESSO FINALIZADO. jobs:", finished.length);
      break;
    }
    if (loops % 100 === 0) console.log("Resumo após", Math.round((Date.now() - start) / 60000), "min");
    await sleep(POLL_MS);
  }

  await prisma.$disconnect();
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
