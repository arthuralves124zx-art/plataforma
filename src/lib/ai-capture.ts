/**
 * Lógica pura (sem browser) do assistente de estudos.
 *
 * Tudo aqui é testável com Vitest: escolha de mimeType, janela de chunks,
 * descarte em seek e política de retry/429 dos envios. O componente
 * `ai-study-assistant.tsx` só conecta isso ao MediaRecorder e ao <video>.
 */

/** Formatos que o Groq aceita e que Chrome Android / Samsung Internet gravam. */
export const AUDIO_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
] as const;

/** Escolhe o primeiro formato de gravação suportado pelo navegador. */
export function pickAudioMimeType(isSupported?: (mimeType: string) => boolean): string | null {
  if (!isSupported) return AUDIO_MIME_CANDIDATES[0];
  for (const candidate of AUDIO_MIME_CANDIDATES) {
    try {
      if (isSupported(candidate)) return candidate;
    } catch {
      // isTypeSupported não deve lançar, mas se lançar seguimos para o próximo.
    }
  }
  return null;
}

/**
 * O schema de `/api/ai/transcript/chunk` aceita apenas `audio/<token>` (sem
 * parâmetros). O MediaRecorder grava `audio/webm;codecs=opus`, então enviamos
 * só o container — o arquivo continua sendo WebM/Opus.
 */
export function normalizeApiMimeType(mimeType: string | null | undefined): string {
  const base = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "audio/webm" || base === "video/webm") return "audio/webm";
  if (base === "audio/ogg" || base === "video/ogg") return "audio/ogg";
  if (base === "audio/mp4" || base === "audio/m4a" || base === "audio/x-m4a" || base === "audio/aac") {
    return "audio/mp4";
  }
  if (base === "audio/mpeg" || base === "audio/mp3") return "audio/mpeg";
  if (base === "audio/wav" || base === "audio/x-wav" || base === "audio/wave") return "audio/wav";
  return "audio/webm";
}

/** O que o navegador oferece para gravar o áudio da aula. */
export type CaptureEnvironment = {
  hasMediaRecorder: boolean;
  hasElementCapture: boolean;
  hasWebAudioCapture: boolean;
  hasSupportedMime: boolean;
  /** `?aiCapture=webaudio`: ignora o captureStream para testar o fallback. */
  forceWebAudio?: boolean;
};

export type CapturePlan =
  | { ok: true; preferElement: boolean }
  | { ok: false; message: string };

const NO_RECORDER_MESSAGE =
  "Seu navegador não suporta a gravação de áudio necessária (MediaRecorder). O assistente não será ativado.";
const NO_MIME_MESSAGE =
  "Seu navegador não suporta um formato de áudio compatível com a transcrição. O assistente não será ativado.";
const NO_CAPTURE_MESSAGE =
  "Seu navegador não permite capturar o áudio do vídeo. O assistente não será ativado.";

/**
 * Decide o caminho de captura. Safari/iOS não tem `captureStream()`, mas
 * suporta Web Audio — nesse caso o assistente funciona com uma pequena perda
 * de eficiência, sem bloquear o aluno com a mensagem de "não suportado".
 */
export function planCapture(env: CaptureEnvironment): CapturePlan {
  if (!env.hasMediaRecorder) return { ok: false, message: NO_RECORDER_MESSAGE };
  if (!env.hasSupportedMime) return { ok: false, message: NO_MIME_MESSAGE };
  if (env.forceWebAudio) {
    return env.hasWebAudioCapture ? { ok: true, preferElement: false } : { ok: false, message: NO_CAPTURE_MESSAGE };
  }
  if (env.hasElementCapture) return { ok: true, preferElement: true };
  if (env.hasWebAudioCapture) return { ok: true, preferElement: false };
  return { ok: false, message: NO_CAPTURE_MESSAGE };
}

export type ChunkWindow = { seq: number; startSec: number; endSec: number };

function safeSec(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Relógio dos chunks. A âncora (`startSec`) é sempre o `video.currentTime`
 * do início do trecho; `seq` só avança quando um trecho é realmente fechado.
 *
 * - pausa: `pause()`/`resume()` só impedem a rotação por tempo.
 * - seek: `seek()` descarta o trecho em andamento e reancora no novo ponto.
 * - fim: `end()` fecha o último trecho e marca a timeline como encerrada.
 */
export class CaptureTimeline {
  private seqCounter = 0;
  private chunkStart: number | null = null;
  private activeFlag = false;
  private endedFlag = false;
  private pausedFlag = false;
  private discardedCounter = 0;

  get active(): boolean {
    return this.activeFlag;
  }

  get ended(): boolean {
    return this.endedFlag;
  }

  get paused(): boolean {
    return this.pausedFlag;
  }

  get seq(): number {
    return this.seqCounter;
  }

  get startSec(): number | null {
    return this.chunkStart;
  }

  get discardedChunks(): number {
    return this.discardedCounter;
  }

  /**
   * Inicia a captura. Devolve a âncora do primeiro chunk.
   * `initialSeq` permite retomar uma transcrição parcial sem sobrescrever os
   * segmentos já salvos (o backend devolve `nextSeq` no `start`).
   */
  begin(at: number, initialSeq = 0): number {
    this.activeFlag = true;
    this.endedFlag = false;
    this.pausedFlag = false;
    this.seqCounter = Number.isFinite(initialSeq) ? Math.max(0, Math.floor(initialSeq)) : 0;
    this.chunkStart = safeSec(at);
    return this.chunkStart;
  }

  /** Reancora o chunk atual (chamado ao iniciar cada MediaRecorder). */
  anchor(at: number): number {
    const value = safeSec(at);
    if (this.activeFlag) this.chunkStart = value;
    return value;
  }

  pause(): void {
    if (this.activeFlag) this.pausedFlag = true;
  }

  resume(): void {
    this.pausedFlag = false;
  }

  /** true quando o tempo de mídia já passou do tamanho configurado do chunk. */
  shouldRotate(at: number, chunkSec: number): boolean {
    if (!this.activeFlag || this.pausedFlag || this.chunkStart === null) return false;
    if (!Number.isFinite(chunkSec) || chunkSec <= 0) return false;
    return safeSec(at) - this.chunkStart >= chunkSec;
  }

  /** Fecha o chunk atual. Devolve null para janelas vazias/invertidas. */
  close(at: number): ChunkWindow | null {
    if (!this.activeFlag || this.chunkStart === null) return null;
    const startSec = this.chunkStart;
    const endSec = safeSec(at);
    this.chunkStart = null;
    if (endSec <= startSec) return null;
    return { seq: this.seqCounter++, startSec, endSec };
  }

  /**
   * Descarta o chunk em andamento e reancora no novo ponto. O `seq` não avança:
   * o próximo trecho reutiliza o número que seria deste.
   */
  seek(at: number): { discarded: boolean; startSec: number } {
    const next = safeSec(at);
    if (!this.activeFlag) return { discarded: false, startSec: next };
    const discarded = this.chunkStart !== null;
    if (discarded) this.discardedCounter += 1;
    this.chunkStart = next;
    return { discarded, startSec: next };
  }

  /** Fecha o último chunk e encerra a timeline. */
  end(at: number): ChunkWindow | null {
    if (!this.activeFlag) return null;
    const chunk = this.close(at);
    this.activeFlag = false;
    this.endedFlag = true;
    this.pausedFlag = false;
    return chunk;
  }
}

export const CHUNK_RETRY_DELAYS_MS = [800, 2000] as const;

export const RATE_LIMIT_MESSAGE = "Cota gratuita atingida. Parei de enviar novos trechos; o que já foi transcrito está salvo.";

/**
 * Limite prático do `keepalive` do fetch: os navegadores impõem ~64 KiB para o
 * corpo total. Usamos 60.000 bytes para deixar folga para cabeçalhos e para o
 * JSON ao redor do base64.
 */
export const KEEPALIVE_MAX_BYTES = 60_000;

/** Decide se um corpo (bytes) pode ser enviado com `keepalive` sem estourar o limite. */
export function canUseKeepalive(payloadBytes: number): boolean {
  return Number.isFinite(payloadBytes) && payloadBytes >= 0 && payloadBytes <= KEEPALIVE_MAX_BYTES;
}

export type UploadFailureKind = "rate_limit" | "retryable" | "permanent";

export type UploadFailure = {
  kind: UploadFailureKind;
  status: number;
  message: string;
};

/** Traduz um status HTTP (ou 0 = falha de rede) em decisão de retry. */
export function classifyUploadFailure(status: number, fallbackMessage = ""): UploadFailure {
  if (status === 429) {
    return { kind: "rate_limit", status, message: RATE_LIMIT_MESSAGE };
  }
  if (status === 0 || status === 408 || status >= 500) {
    return {
      kind: "retryable",
      status,
      message: fallbackMessage || "Falha de rede ao enviar o áudio. Tentando novamente…",
    };
  }
  if (status === 401) {
    return { kind: "permanent", status, message: "Sessão expirada. Entre novamente para continuar transcrevendo." };
  }
  if (status === 403) {
    return { kind: "permanent", status, message: "Sessão inválida ou CSRF expirado. Recarregue a página e tente novamente." };
  }
  return {
    kind: "permanent",
    status,
    message: fallbackMessage || `O servidor recusou o trecho (${status || "sem status"}).`,
  };
}

export type UploadRetryResult<T> =
  | { ok: true; value: T }
  | { ok: false; failure: UploadFailure };

/**
 * Executa `send` com no máximo 2 retries curtos para falhas transitórias.
 * 429 e 4xx permanentes nunca são repetidos.
 */
export async function uploadChunkWithRetry<T>(input: {
  send: (attempt: number) => Promise<T>;
  statusOf?: (error: unknown) => number;
  sleep?: (ms: number) => Promise<void>;
  delays?: readonly number[];
}): Promise<UploadRetryResult<T>> {
  const delays = input.delays ?? CHUNK_RETRY_DELAYS_MS;
  const statusOf = input.statusOf ?? (() => 0);
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let last: UploadFailure | null = null;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      return { ok: true, value: await input.send(attempt) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      last = classifyUploadFailure(statusOf(error), message);
      if (last.kind !== "retryable" || attempt >= delays.length) {
        return { ok: false, failure: last };
      }
      await sleep(delays[attempt] ?? 0);
    }
  }
  return { ok: false, failure: last ?? classifyUploadFailure(0) };
}
