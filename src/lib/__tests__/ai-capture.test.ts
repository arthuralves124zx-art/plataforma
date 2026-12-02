import { describe, expect, it } from "vitest";
import { chunkSchema } from "../ai/schemas";
import {
  CaptureTimeline,
  KEEPALIVE_MAX_BYTES,
  canUseKeepalive,
  classifyUploadFailure,
  normalizeApiMimeType,
  pickAudioMimeType,
  planCapture,
  uploadChunkWithRetry,
} from "../ai-capture";

describe("mimeType do áudio", () => {
  it("prefere audio/webm;codecs=opus quando o navegador suporta", () => {
    const supported = new Set(["audio/webm;codecs=opus", "audio/webm"]);
    expect(pickAudioMimeType((mime) => supported.has(mime))).toBe("audio/webm;codecs=opus");
  });

  it("cai para o próximo formato suportado", () => {
    expect(pickAudioMimeType((mime) => mime === "audio/mp4")).toBe("audio/mp4");
  });

  it("devolve null quando nenhum formato é suportado", () => {
    expect(pickAudioMimeType(() => false)).toBeNull();
  });

  it("remove parâmetros de codec antes de enviar à API", () => {
    expect(normalizeApiMimeType("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(normalizeApiMimeType("audio/ogg; codecs=opus")).toBe("audio/ogg");
    expect(normalizeApiMimeType("audio/mp4")).toBe("audio/mp4");
    expect(normalizeApiMimeType("audio/x-m4a")).toBe("audio/mp4");
    expect(normalizeApiMimeType("")).toBe("audio/webm");
  });

  it("mimeType normalizado casa com o schema real do chunk", () => {
    const base = {
      lessonId: "lesson-1",
      sessionId: "session-1",
      seq: 0,
      startSec: 0,
      endSec: 30,
      audioBase64: "AAAA",
    };

    // O schema rejeita parâmetros de codec; é por isso que enviamos só o container.
    expect(chunkSchema.safeParse({ ...base, mimeType: "audio/webm;codecs=opus" }).success).toBe(false);
    expect(
      chunkSchema.safeParse({ ...base, mimeType: normalizeApiMimeType("audio/webm;codecs=opus") }).success,
    ).toBe(true);
  });
});

describe("CaptureTimeline", () => {
  it("divide a reprodução em chunks com seq crescente e timestamps reais", () => {
    const timeline = new CaptureTimeline();
    expect(timeline.begin(10)).toBe(10);

    expect(timeline.close(40)).toEqual({ seq: 0, startSec: 10, endSec: 40 });
    timeline.anchor(40);
    expect(timeline.close(70)).toEqual({ seq: 1, startSec: 40, endSec: 70 });
    expect(timeline.seq).toBe(2);
  });

  it("retoma a numeração a partir de nextSeq sem sobrescrever segmentos antigos", () => {
    const timeline = new CaptureTimeline();
    timeline.begin(120, 7);

    expect(timeline.seq).toBe(7);
    expect(timeline.close(150)).toEqual({ seq: 7, startSec: 120, endSec: 150 });
    expect(timeline.close(180)).toBeNull();

    timeline.anchor(150);
    expect(timeline.close(180)).toEqual({ seq: 8, startSec: 150, endSec: 180 });
  });

  it("trata nextSeq inválido como 0", () => {
    const negative = new CaptureTimeline();
    expect(negative.begin(0, -5)).toBe(0);
    expect(negative.seq).toBe(0);

    const invalid = new CaptureTimeline();
    expect(invalid.begin(0, Number.NaN)).toBe(0);
    expect(invalid.seq).toBe(0);
  });

  it("não rotaciona enquanto o vídeo está pausado", () => {
    const timeline = new CaptureTimeline();
    timeline.begin(0);
    timeline.pause();

    expect(timeline.paused).toBe(true);
    expect(timeline.shouldRotate(120, 30)).toBe(false);

    timeline.resume();
    expect(timeline.shouldRotate(120, 30)).toBe(true);
    // Pausa não fecha o chunk: o trecho continua do mesmo startSec.
    expect(timeline.close(120)).toEqual({ seq: 0, startSec: 0, endSec: 120 });
  });

  it("descarta o chunk em andamento no seek e reutiliza o seq", () => {
    const timeline = new CaptureTimeline();
    timeline.begin(0);
    expect(timeline.close(30)).toEqual({ seq: 0, startSec: 0, endSec: 30 });

    timeline.anchor(30);
    const seek = timeline.seek(120);
    expect(seek).toEqual({ discarded: true, startSec: 120 });
    expect(timeline.seq).toBe(1);
    expect(timeline.discardedChunks).toBe(1);

    // O trecho descartado não vira chunk; o próximo usa seq 1.
    expect(timeline.close(150)).toEqual({ seq: 1, startSec: 120, endSec: 150 });
  });

  it("seek sem chunk aberto apenas reancora", () => {
    const timeline = new CaptureTimeline();
    timeline.begin(0);
    timeline.close(10);

    const seek = timeline.seek(50);
    expect(seek).toEqual({ discarded: false, startSec: 50 });
    expect(timeline.discardedChunks).toBe(0);
  });

  it("fecha o último chunk no ended e encerra a timeline", () => {
    const timeline = new CaptureTimeline();
    timeline.begin(0);

    expect(timeline.end(45)).toEqual({ seq: 0, startSec: 0, endSec: 45 });
    expect(timeline.ended).toBe(true);
    expect(timeline.active).toBe(false);
    expect(timeline.end(60)).toBeNull();
    expect(timeline.close(60)).toBeNull();
  });

  it("descarta janelas vazias ou invertidas sem consumir seq", () => {
    const timeline = new CaptureTimeline();
    timeline.begin(30);

    expect(timeline.close(30)).toBeNull();
    expect(timeline.seq).toBe(0);

    timeline.anchor(30);
    expect(timeline.close(10)).toBeNull();
    expect(timeline.seq).toBe(0);
  });
});

describe("keepalive", () => {
  it("permite keepalive até o limite prático de 64 KiB", () => {
    expect(canUseKeepalive(0)).toBe(true);
    expect(canUseKeepalive(1024)).toBe(true);
    expect(canUseKeepalive(KEEPALIVE_MAX_BYTES)).toBe(true);
    expect(KEEPALIVE_MAX_BYTES).toBeLessThan(64 * 1024);
  });

  it("recusa keepalive para chunks grandes (base64 + JSON acima do limite)", () => {
    expect(canUseKeepalive(KEEPALIVE_MAX_BYTES + 1)).toBe(false);
    // ~30s de áudio a 64 kbps ≈ 240 KB binários / ~320 KB em base64.
    expect(canUseKeepalive(320_000)).toBe(false);
  });

  it("recusa valores inválidos", () => {
    expect(canUseKeepalive(Number.NaN)).toBe(false);
    expect(canUseKeepalive(Number.POSITIVE_INFINITY)).toBe(false);
    expect(canUseKeepalive(-1)).toBe(false);
  });
});

describe("envio de chunks", () => {
  it("repete falhas de rede e devolve o sucesso", async () => {
    const delays: number[] = [];
    let calls = 0;
    const result = await uploadChunkWithRetry({
      send: async () => {
        calls += 1;
        if (calls === 1) throw { status: 0 };
        return { text: "ok" };
      },
      statusOf: (error) => (error as { status?: number }).status ?? 0,
      sleep: async (ms) => {
        delays.push(ms);
      },
      delays: [10, 20],
    });

    expect(result).toEqual({ ok: true, value: { text: "ok" } });
    expect(calls).toBe(2);
    expect(delays).toEqual([10]);
  });

  it("não repete 429 e sinaliza cota gratuita", async () => {
    let calls = 0;
    const result = await uploadChunkWithRetry({
      send: async () => {
        calls += 1;
        throw { status: 429 };
      },
      statusOf: (error) => (error as { status?: number }).status ?? 0,
      sleep: async () => {
        throw new Error("não deveria dormir");
      },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.kind).toBe("rate_limit");
      expect(result.failure.message).toContain("Cota gratuita");
    }
    expect(calls).toBe(1);
  });

  it("não repete erros permanentes (400)", async () => {
    let calls = 0;
    const result = await uploadChunkWithRetry({
      send: async () => {
        calls += 1;
        throw new Error("payload inválido");
      },
      statusOf: () => 400,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.kind).toBe("permanent");
      expect(result.failure.message).toBe("payload inválido");
    }
    expect(calls).toBe(1);
  });

  it("esgota as 2 tentativas extras em falhas 5xx", async () => {
    const delays: number[] = [];
    let calls = 0;
    const result = await uploadChunkWithRetry({
      send: async () => {
        calls += 1;
        throw { status: 503 };
      },
      statusOf: (error) => (error as { status?: number }).status ?? 0,
      sleep: async (ms) => {
        delays.push(ms);
      },
      delays: [10, 20],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.kind).toBe("retryable");
    expect(calls).toBe(3);
    expect(delays).toEqual([10, 20]);
  });

  it("classifica 401 como definitivo com mensagem de sessão", () => {
    const failure = classifyUploadFailure(401);
    expect(failure.kind).toBe("permanent");
    expect(failure.message).toContain("Sessão expirada");
  });
});

describe("planCapture (captura no desktop e no celular)", () => {
  const base = {
    hasMediaRecorder: true,
    hasElementCapture: true,
    hasWebAudioCapture: true,
    hasSupportedMime: true,
  };

  it("prefere captureStream quando o navegador suporta", () => {
    expect(planCapture(base)).toEqual({ ok: true, preferElement: true });
  });

  it("usa Web Audio no Safari/iOS, onde captureStream não existe", () => {
    expect(planCapture({ ...base, hasElementCapture: false })).toEqual({ ok: true, preferElement: false });
  });

  it("permite forçar Web Audio para testar o fallback no desktop", () => {
    expect(planCapture({ ...base, forceWebAudio: true })).toEqual({ ok: true, preferElement: false });
  });

  it("bloqueia quando nenhum caminho de captura existe", () => {
    const plan = planCapture({ ...base, hasElementCapture: false, hasWebAudioCapture: false });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.message).toContain("não permite capturar o áudio");
  });

  it("bloqueia sem MediaRecorder mesmo com captura disponível", () => {
    const plan = planCapture({ ...base, hasMediaRecorder: false });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.message).toContain("MediaRecorder");
  });

  it("bloqueia quando não há formato de áudio aceito pela transcrição", () => {
    const plan = planCapture({ ...base, hasSupportedMime: false });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.message).toContain("formato de áudio");
  });
});
