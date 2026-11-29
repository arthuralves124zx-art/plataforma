import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";

const databaseUrl = process.env.DATABASE_URL ?? "file:/data/db/lumina.db";
const source = path.resolve(databaseUrl.replace(/^file:/, ""));
const backupDir = path.resolve(process.env.BACKUP_DIR ?? "/data/backups");
const keepDays = Number(process.env.BACKUP_KEEP_DAYS ?? 14);

mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const target = path.join(backupDir, `lumina-${stamp}.db`);

const db = new DatabaseSync(source);
db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
db.close();

if (Number.isFinite(keepDays) && keepDays > 0) {
  const cutoff = Date.now() - keepDays * 86_400_000;
  for (const name of readdirSync(backupDir)) {
    if (!/^lumina-.*\.db$/.test(name)) continue;
    const full = path.join(backupDir, name);
    if (statSync(full).mtimeMs < cutoff) unlinkSync(full);
  }
}

console.log(`Backup criado: ${target}`);
