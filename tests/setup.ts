import path from "node:path";

Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: "file:./test.db",
  ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  APP_SECRET: "test-app-secret-only-for-tests",
  STORAGE_DIR: path.resolve(process.cwd(), "test-storage/videos"),
  CACHE_DIR: path.resolve(process.cwd(), "test-storage/cache"),
  QUESTION_STORAGE_DIR: path.resolve(process.cwd(), "test-storage/questions"),
  LUMINA_DISABLE_QUESTION_IMPORT_WORKER: "1",
  LUMINA_QUESTION_OCR_DISABLED: "1",
});
