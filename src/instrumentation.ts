export async function register() {
  // Permite rodar o painel sem iniciar um segundo worker quando a fila já está
  // sendo processada por um processo externo (importação longa e sequencial).
  const workerDisabled = process.env.LUMINA_DISABLE_IMPORT_WORKER === "1";
  if (process.env.NEXT_RUNTIME === "nodejs" && !workerDisabled) {
    const { startImportWorker } = await import("./lib/importer/worker");
    await startImportWorker();
  }
}
