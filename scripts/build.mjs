import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

// Compilar no celular (Termux/proot) estoura a RAM e o Android mata o Termux,
// derrubando SSH, túnel e o app. O build oficial é feito no PC e enviado
// pronto (`deploy/termux/push-from-pc.ps1`). Isso é uma trava de segurança:
// para compilar no aparelho mesmo assim, use ALLOW_TERMUX_BUILD=1.
function isTermux() {
  if (process.env.ALLOW_TERMUX_BUILD === "1") return false;
  if (process.env.TERMUX_VERSION) return true;
  if ((process.env.PREFIX ?? "").includes("com.termux")) return true;
  if (existsSync("/data/data/com.termux/files/usr")) return true;
  try {
    return readFileSync("/proc/version", "utf8").includes("PRoot");
  } catch {
    return false;
  }
}

if (isTermux()) {
  console.error(
    [
      "",
      "Build bloqueado: detectei Termux/Android.",
      "Compilar aqui derruba o Termux por falta de memória.",
      "",
      "Faça o build no PC e envie pronto:",
      "  pwsh -File deploy/termux/push-from-pc.ps1",
      "",
      "Se for realmente necessário compilar no aparelho (com o Termux em",
      "primeiro plano e o celular carregando), rode:",
      "  ALLOW_TERMUX_BUILD=1 NODE_OPTIONS=--max-old-space-size=1024 npm run build",
      "",
    ].join("\n"),
  );
  process.exit(1);
}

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
