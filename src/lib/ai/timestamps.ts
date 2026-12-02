import { createHash } from "node:crypto";
import type { TimeRef } from "./material-schema";

/**
 * Resolução de timestamps contra os segmentos reais da transcrição.
 *
 * A IA só pode devolver horários que copiou dos marcadores. Ainda assim, o
 * servidor valida cada horário: se ele não corresponder a um segmento real
 * (com uma tolerância pequena), o timestamp é descartado em vez de virar um
 * botão que leva ao lugar errado.
 */

export type TimestampSegment = {
  id: string;
  seq: number;
  startSec: number;
  endSec: number;
  text: string;
};

export type RawTime = {
  startSec?: number | null;
  endSec?: number | null;
} | null | undefined;

const START_TOLERANCE_SEC = 6;
const END_TOLERANCE_SEC = 8;
const APPROXIMATE_THRESHOLD_SEC = 2;

function findSegmentFor(
  segments: TimestampSegment[],
  seconds: number,
  tolerance: number,
  mode: "start" | "end" = "start",
): TimestampSegment | null {
  const containing = segments.find(
    (segment) => seconds >= segment.startSec && seconds <= segment.endSec,
  );
  if (containing) return containing;

  let best: TimestampSegment | null = null;
  let bestDistance = Infinity;
  for (const segment of segments) {
    const distance = Math.abs((mode === "start" ? segment.startSec : segment.endSec) - seconds);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = segment;
    }
  }
  return bestDistance <= tolerance ? best : null;
}

export function segmentsOverlapping(
  segments: TimestampSegment[],
  startSec: number,
  endSec: number,
): TimestampSegment[] {
  return segments.filter(
    (segment) => segment.startSec < endSec - 0.01 && segment.endSec > startSec + 0.01,
  );
}

/**
 * Converte o horário devolvido pela IA em uma referência temporal confiável.
 * Devolve `null` quando não há um segmento real correspondente.
 */
export function resolveTimeRef(input: {
  raw: RawTime;
  segments: TimestampSegment[];
  lessonDurationSec?: number | null;
}): TimeRef | null {
  const { raw, segments } = input;
  if (!raw || !segments.length) return null;

  const rawStart = typeof raw.startSec === "number" && Number.isFinite(raw.startSec) ? raw.startSec : null;
  if (rawStart === null) return null;

  const maxSeconds = input.lessonDurationSec && input.lessonDurationSec > 0
    ? input.lessonDurationSec
    : Math.max(...segments.map((segment) => segment.endSec));
  if (rawStart > maxSeconds + 1) return null;

  const startSegment = findSegmentFor(segments, rawStart, START_TOLERANCE_SEC);
  if (!startSegment) return null;

  const startSec = startSegment.startSec;
  let endSec = startSegment.endSec;

  const rawEnd = typeof raw.endSec === "number" && Number.isFinite(raw.endSec) ? raw.endSec : null;
  let approximate = Math.abs(rawStart - startSec) > APPROXIMATE_THRESHOLD_SEC;

  if (rawEnd !== null && rawEnd > rawStart) {
    const endSegment = findSegmentFor(segments, rawEnd, END_TOLERANCE_SEC, "end");
    if (endSegment && endSegment.endSec >= startSec) {
      endSec = Math.max(endSegment.endSec, startSec);
      approximate = approximate || Math.abs(rawEnd - endSec) > APPROXIMATE_THRESHOLD_SEC;
    }
  }

  const overlapping = segmentsOverlapping(segments, startSec, endSec);
  const sourceSegmentIds = (overlapping.length ? overlapping : [startSegment]).map((segment) => segment.id);

  return {
    startSec,
    endSec: Math.min(endSec, maxSeconds),
    sourceSegmentIds,
    approximate,
  };
}

/** Hash estável da transcrição (texto + tempos) para detectar material desatualizado. */
export function computeTranscriptHash(text: string, segments: TimestampSegment[]): string {
  const payload = [
    text.trim(),
    ...segments.map((segment) => `${segment.seq}|${segment.startSec.toFixed(3)}|${segment.endSec.toFixed(3)}|${segment.text.trim()}`),
  ].join("\n");
  return createHash("sha256").update(payload).digest("hex").slice(0, 40);
}

export function coverageFromSegments(segments: TimestampSegment[]): { start: number; end: number }[] {
  const sorted = segments
    .filter((segment) => Number.isFinite(segment.startSec) && Number.isFinite(segment.endSec))
    .sort((a, b) => a.startSec - b.startSec);
  const merged: { start: number; end: number }[] = [];
  for (const segment of sorted) {
    const last = merged[merged.length - 1];
    if (last && segment.startSec <= last.end + 0.5) {
      last.end = Math.max(last.end, segment.endSec);
    } else {
      merged.push({ start: segment.startSec, end: segment.endSec });
    }
  }
  return merged;
}
