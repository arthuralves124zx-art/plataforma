import { startImportWorker } from "./src/lib/importer/worker";

async function main() {
  await startImportWorker();
  console.log("WORKER PERSISTENTE ATIVO");
  // Mantém o processo vivo entre jobs (sem unref).
  setInterval(() => {}, 60_000);
}

main().catch((e) => { console.error(e); process.exit(1); });
