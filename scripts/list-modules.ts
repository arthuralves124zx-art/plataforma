import { prisma } from "../src/lib/db";

async function main() {
  const name = process.argv[2] ?? "Física";
  const modules = await prisma.module.findMany({
    where: { subject: { name } },
    select: { name: true, front: true, sortOrder: true },
    orderBy: { sortOrder: "asc" },
  });
  console.log(modules.map((m) => `${m.front}:${m.name}`).join("\n"));
}

main().catch(console.error).finally(() => prisma.$disconnect());
