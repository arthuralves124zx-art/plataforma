import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/http";
import { lessonWorkerRetryDelay } from "../src/lib/questions/generation/lesson-worker";

describe("retry do worker de questões por aula", () => {
  it("respeita o retryAfter de um 429, limitado a 60s", () => {
    expect(lessonWorkerRetryDelay(new ApiError(429, "limite", { retryAfterMs: 30_000 }), 0)).toBe(30_000);
    expect(lessonWorkerRetryDelay(new ApiError(429, "limite", { retryAfterMs: 120_000 }), 0)).toBe(60_000);
    expect(lessonWorkerRetryDelay(new ApiError(429, "limite"), 0)).toBe(12_000);
  });

  it("repete uma vez falhas temporárias (503/504) após 15s", () => {
    expect(lessonWorkerRetryDelay(new ApiError(503, "indisponível"), 0)).toBe(15_000);
    expect(lessonWorkerRetryDelay(new ApiError(504, "demorou"), 0)).toBe(15_000);
    expect(lessonWorkerRetryDelay(new ApiError(503, "indisponível"), 1)).toBeNull();
    expect(lessonWorkerRetryDelay(new ApiError(504, "demorou"), 1)).toBeNull();
  });

  it("não repete erros definitivos nem erros que não são da API", () => {
    expect(lessonWorkerRetryDelay(new ApiError(502, "formato"), 0)).toBeNull();
    expect(lessonWorkerRetryDelay(new ApiError(400, "inválido"), 0)).toBeNull();
    expect(lessonWorkerRetryDelay(new Error("qualquer"), 0)).toBeNull();
  });
});
