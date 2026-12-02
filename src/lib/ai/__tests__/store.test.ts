import { beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst } = vi.hoisted(() => ({ findFirst: vi.fn() }));

vi.mock("@/lib/db", () => ({
  prisma: { lessonTranscriptSegment: { findFirst } },
}));

import { nextSeqFor } from "../store";

describe("nextSeqFor", () => {
  beforeEach(() => {
    findFirst.mockReset();
  });

  it("devolve 0 quando a transcrição não tem segmentos", async () => {
    findFirst.mockResolvedValue(null);
    await expect(nextSeqFor("transcript-1")).resolves.toBe(0);
  });

  it("devolve max(seq) + 1", async () => {
    findFirst.mockResolvedValue({ seq: 7 });
    await expect(nextSeqFor("transcript-1")).resolves.toBe(8);
  });

  it("consulta o maior seq da transcrição em ordem decrescente", async () => {
    findFirst.mockResolvedValue({ seq: 2 });
    await nextSeqFor("transcript-1");

    expect(findFirst).toHaveBeenCalledWith({
      where: { transcriptId: "transcript-1" },
      orderBy: { seq: "desc" },
      select: { seq: true },
    });
  });
});
