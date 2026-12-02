import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  requireCsrf: vi.fn(),
  lessonExists: vi.fn(),
  isFullyCompleted: vi.fn(),
  getTranscript: vi.fn(),
  getLock: vi.fn(),
  touchLock: vi.fn(),
  acquireLock: vi.fn(),
  releaseLock: vi.fn(),
  startTranscriptRecord: vi.fn(),
  nextSeqFor: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireUser: mocks.requireUser,
  requireCsrf: mocks.requireCsrf,
}));

vi.mock("@/lib/ai/flags", () => ({
  assertAiAssistantEnabled: vi.fn(),
}));

vi.mock("@/lib/ai/store", () => ({
  acquireLock: mocks.acquireLock,
  getLock: mocks.getLock,
  getTranscript: mocks.getTranscript,
  isFullyCompleted: mocks.isFullyCompleted,
  lessonExists: mocks.lessonExists,
  nextSeqFor: mocks.nextSeqFor,
  releaseLock: mocks.releaseLock,
  startTranscriptRecord: mocks.startTranscriptRecord,
  touchLock: mocks.touchLock,
}));

vi.mock("@/lib/env", () => ({
  env: { GROQ_MODEL: "whisper-test", AI_CHUNK_SEC: 30 },
}));

import { POST } from "@/app/api/ai/transcript/start/route";

function makeRequest() {
  return new NextRequest("http://localhost/api/ai/transcript/start", {
    method: "POST",
    headers: { "content-type": "application/json", "x-csrf-token": "csrf" },
    body: JSON.stringify({ lessonId: "lesson-1", language: "pt-BR" }),
  });
}

async function bodyOf(response: Response) {
  return (await response.json()) as Record<string, unknown>;
}

const future = () => new Date(Date.now() + 5 * 60_000);
const past = () => new Date(Date.now() - 5 * 60_000);

describe("POST /api/ai/transcript/start", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireUser.mockResolvedValue({ id: "user-1", name: "U", email: "u@example.com", role: "STUDENT" });
    mocks.lessonExists.mockResolvedValue(true);
    mocks.isFullyCompleted.mockResolvedValue(false);
    mocks.getTranscript.mockResolvedValue(null);
    mocks.getLock.mockResolvedValue(null);
    mocks.acquireLock.mockResolvedValue(true);
    mocks.touchLock.mockResolvedValue(true);
    mocks.startTranscriptRecord.mockResolvedValue({ id: "transcript-1", status: "starting" });
    mocks.nextSeqFor.mockResolvedValue(0);
  });

  it("inicia uma sessão nova com nextSeq 0", async () => {
    const response = await POST(makeRequest());
    const body = await bodyOf(response);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      cached: false,
      sessionId: "transcript-1",
      chunkSec: 30,
      nextSeq: 0,
    });
    expect(mocks.acquireLock).toHaveBeenCalledTimes(1);
  });

  it("retoma uma transcrição partial do próprio usuário e devolve nextSeq", async () => {
    mocks.getTranscript.mockResolvedValue({ id: "transcript-1", status: "partial" });
    mocks.getLock.mockResolvedValue({
      status: "locked",
      lockedBy: "user-1",
      lockExpiresAt: future(),
    });
    mocks.nextSeqFor.mockResolvedValue(7);

    const response = await POST(makeRequest());
    const body = await bodyOf(response);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ cached: false, sessionId: "transcript-1", nextSeq: 7 });
    expect(mocks.touchLock).toHaveBeenCalledWith("lesson-1", "user-1");
    expect(mocks.acquireLock).not.toHaveBeenCalled();
    expect(mocks.nextSeqFor).toHaveBeenCalledWith("transcript-1");
  });

  it("retoma quando o lock expirou, mesmo que seja de outro usuário", async () => {
    mocks.getTranscript.mockResolvedValue({ id: "transcript-1", status: "transcribing" });
    mocks.getLock.mockResolvedValue({
      status: "locked",
      lockedBy: "user-2",
      lockExpiresAt: past(),
    });
    mocks.nextSeqFor.mockResolvedValue(3);

    const response = await POST(makeRequest());
    const body = await bodyOf(response);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ sessionId: "transcript-1", nextSeq: 3 });
    expect(mocks.acquireLock).toHaveBeenCalledTimes(1);
  });

  it("responde 409 quando outra pessoa mantém o lock ativo", async () => {
    mocks.getTranscript.mockResolvedValue({ id: "transcript-1", status: "transcribing" });
    mocks.getLock.mockResolvedValue({
      status: "locked",
      lockedBy: "user-2",
      lockExpiresAt: future(),
    });

    const response = await POST(makeRequest());
    const body = await bodyOf(response);

    expect(response.status).toBe(409);
    expect(String(body.error)).toContain("Outra pessoa está transcrevendo esta aula");
    expect(mocks.startTranscriptRecord).not.toHaveBeenCalled();
  });

  it("responde 409 enquanto a transcrição está finalizando", async () => {
    mocks.getTranscript.mockResolvedValue({ id: "transcript-1", status: "finalizing" });

    const response = await POST(makeRequest());
    const body = await bodyOf(response);

    expect(response.status).toBe(409);
    expect(String(body.error)).toContain("sendo finalizada");
    expect(mocks.startTranscriptRecord).not.toHaveBeenCalled();
  });

  it("devolve cached quando transcrição e material já estão completos", async () => {
    mocks.isFullyCompleted.mockResolvedValue(true);

    const response = await POST(makeRequest());
    const body = await bodyOf(response);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ cached: true, status: "completed" });
    expect(mocks.acquireLock).not.toHaveBeenCalled();
    expect(mocks.startTranscriptRecord).not.toHaveBeenCalled();
  });
});
