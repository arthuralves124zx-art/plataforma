import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    setupFiles: ["./tests/setup.ts"],
    globalSetup: "./tests/global-setup.ts",
    fileParallelism: false,
    hookTimeout: 60_000,
    testTimeout: 60_000,
    exclude: ["**/node_modules/**", "**/dist/**", "**/.next/**", ".agents/**", ".claude/**"],
  },
  resolve: {
    alias: { "@": path.resolve(root, "./src") },
  },
});
