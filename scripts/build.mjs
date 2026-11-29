import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import path from "node:path";

// O build não precisa dos segredos reais: eles são validados apenas em runtime.
// Valores temporários evitam que o Next.js tente prerenderizar páginas com o
// banco de desenvolvimento e falhem em plataformas que fazem build na nuvem.
const createdDatabase = !process.env.DATABASE_URL;
const env = {
  ...process.env,
  DATABASE_URL: process.env.DATABASE_URL ?? "file:./build.db",
  ENCRYPTION_KEY: process.env.ENCRYPTION_KEY ?? randomBytes(32).toString("hex"),
  APP_SECRET: process.env.APP_SECRET ?? randomBytes(32).toString("hex"),
  NEXT_TELEMETRY_DISABLED: process.env.NEXT_TELEMETRY_DISABLED ?? "1",
};

if (createdDatabase) {
  const prismaBin = path.join(process.cwd(), "node_modules", "prisma", "build", "index.js");
  const push = spawnSync(process.execPath, [prismaBin, "db", "push", "--skip-generate"], { stdio: "inherit", env });
  if (push.status !== 0) process.exit(push.status ?? 1);
}

const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
const result = spawnSync(process.execPath, [nextBin, "build"], { stdio: "inherit", env });

if (createdDatabase) {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    rmSync(path.join(process.cwd(), "prisma", `build.db${suffix}`), { force: true });
  }
}

process.exit(result.status ?? 1);
