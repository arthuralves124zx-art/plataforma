import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export default function setup() {
  const root = process.cwd();
  const dbEnv = { ...process.env, DATABASE_URL: "file:./test.db" };
  execSync("npx prisma db push --skip-generate --force-reset", {
    cwd: root,
    env: dbEnv,
    stdio: "ignore",
  });

  const videoDir = path.resolve(root, "test-storage/videos");
  mkdirSync(videoDir, { recursive: true });
  const chunk = Buffer.alloc(1024);
  for (let i = 0; i < chunk.length; i++) chunk[i] = i % 251;
  writeFileSync(path.join(videoDir, "range-fixture.mp4"), Buffer.concat(Array.from({ length: 64 }, () => chunk)));
}
