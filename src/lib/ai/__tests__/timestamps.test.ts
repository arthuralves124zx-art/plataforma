import { describe, expect, it } from "vitest";
import {
  computeTranscriptHash,
  coverageFromSegments,
  resolveTimeRef,
  segmentsOverlapping,
  type TimestampSegment,
} from "../timestamps";

const segments: TimestampSegment[] = [
  { id: "s1", seq: 0, startSec: 73.562, endSec: 103.571, text: "Axiomas são princípios." },
  { id: "s2", seq: 1, startSec: 103.571, endSec: 134.566, text: "O cavalo se move em L." },
  { id: "s3", seq: 2, startSec: 134.566, endSec: 150.407, text: "Tudo é construído a partir das regras." },
];

describe("resolveTimeRef", () => {
  it("ancora o horário no segmento real e preenche sourceSegmentIds", () => {
    const time = resolveTimeRef({ raw: { startSec: 73 }, segments, lessonDurationSec: 1076 });
    expect(time).toEqual({
      startSec: 73.562,
      endSec: 103.571,
      sourceSegmentIds: ["s1"],
      approximate: false,
    });
  });

  it("estende até o segmento final e marca aproximação quando o fim é impreciso", () => {
    const time = resolveTimeRef({ raw: { startSec: 104, endSec: 120 }, segments, lessonDurationSec: 1076 });
    expect(time?.startSec).toBe(103.571);
    expect(time?.endSec).toBe(134.566);
    expect(time?.sourceSegmentIds).toEqual(["s2"]);
    expect(time?.approximate).toBe(true);
  });

  it("descarta horário que não existe na transcrição", () => {
    expect(resolveTimeRef({ raw: { startSec: 900, endSec: 950 }, segments, lessonDurationSec: 1076 })).toBeNull();
  });

  it("devolve null quando não há segmentos confiáveis", () => {
    expect(resolveTimeRef({ raw: { startSec: 10 }, segments: [], lessonDurationSec: 100 })).toBeNull();
  });

  it("cruza corretamente segmentos sobrepostos", () => {
    expect(segmentsOverlapping(segments, 100, 110).map((segment) => segment.id)).toEqual(["s1", "s2"]);
  });
});

describe("hash e cobertura", () => {
  it("é estável e muda quando o texto muda", () => {
    const first = computeTranscriptHash("texto da aula", segments);
    const second = computeTranscriptHash("texto da aula", segments);
    const changed = computeTranscriptHash("texto da aula alterado", segments);
    expect(first).toBe(second);
    expect(changed).not.toBe(first);
  });

  it("une intervalos de cobertura", () => {
    expect(
      coverageFromSegments([
        ...segments,
        { id: "s4", seq: 3, startSec: 151, endSec: 170, text: "continuação" },
      ]),
    ).toEqual([
      { start: 73.562, end: 150.407 },
      { start: 151, end: 170 },
    ]);
  });
});
