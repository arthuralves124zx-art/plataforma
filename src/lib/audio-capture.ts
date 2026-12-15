/**
 * Captura de áudio do <video> para o assistente de estudos.
 *
 * Dois caminhos, do mais eficiente para o mais compatível:
 *
 * 1. `video.captureStream()` — Chrome/Edge/Firefox desktop e Chrome Android.
 *    Devolve um MediaStream direto do elemento, sem tocar no áudio.
 * 2. Web Audio (`createMediaElementSource` + `MediaStreamAudioDestinationNode`)
 *    — necessário no Safari/iOS, onde `captureStream()` não existe. A fonte é
 *    ligada a um destino de MediaStream (para o MediaRecorder) e também ao
 *    `destination` do contexto (para o aluno continuar ouvindo a aula).
 *
 * Em ambos os casos o componente segue enviando chunks de ~30s para a API.
 * Este módulo é client-only: nunca importar em código de servidor.
 */

type CaptureVideo = HTMLVideoElement & {
  captureStream?: () => MediaStream;
  mozCaptureStream?: () => MediaStream;
};

type AudioContextCtor = typeof AudioContext;

type Pipeline = {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  sink: MediaStreamAudioDestinationNode;
  /** Nó final antes do destino: mantém volume normal (1.0). */
  listener: GainNode;
  /** Ganho extra opcional (clareza/reforço). 1.0 = desligado. */
  boostGain: GainNode;
  /** Compressor/limiter para evitar clipping quando o ganho é alto. */
  compressor: DynamicsCompressorNode;
  connected: boolean;
};

export type AudioCapture = {
  stream: MediaStream;
  mode: "element" | "webaudio";
  /** Devolve o áudio ao player e libera o gravador. */
  release: () => void;
  /** iOS suspende o AudioContext ao trocar de app/aba; isto retoma. */
  resume: () => Promise<void>;
};

export type AudioEnhancementState = {
  enabled: boolean;
  /** Ganho linear aplicado (1.0 = sem reforço). */
  gain: number;
};

export const MAX_BOOST_GAIN = 3; // 300% (~+9.5 dB), limite seguro; compressor evita picos.
export const DEFAULT_BOOST_GAIN = 1.75;

const pipelines = new WeakMap<HTMLVideoElement, Pipeline>();

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  if (scope.AudioContext) return scope.AudioContext;
  if (scope.webkitAudioContext) return scope.webkitAudioContext;
  // Safari antigo expõe apenas o construtor global prefixado.
  return typeof AudioContext !== "undefined" ? AudioContext : null;
}

/** `captureStream()` existe neste navegador? */
export function hasElementCapture(): boolean {
  if (typeof window === "undefined") return false;
  const proto = window.HTMLVideoElement?.prototype as CaptureVideo | undefined;
  return Boolean(proto && (typeof proto.captureStream === "function" || typeof proto.mozCaptureStream === "function"));
}

/** Web Audio consegue gerar um MediaStream (caminho do Safari/iOS)? */
export function canUseWebAudioCapture(): boolean {
  const Ctor = audioContextCtor();
  if (!Ctor) return false;
  const proto = Ctor.prototype as AudioContext;
  return (
    typeof proto.createMediaElementSource === "function" &&
    typeof proto.createMediaStreamDestination === "function"
  );
}

/**
 * Força o caminho Web Audio com `?aiCapture=webaudio`. Serve para validar o
 * fallback em um navegador desktop sem precisar de um iPhone.
 */
export function forceWebAudioRequested(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return new URLSearchParams(window.location.search).get("aiCapture") === "webaudio";
  } catch {
    return false;
  }
}

function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // A faixa já pode ter sido encerrada pelo navegador.
    }
  }
}

function getPipeline(video: HTMLVideoElement): Pipeline | null {
  const existing = pipelines.get(video);
  if (existing) return existing;

  const Ctor = audioContextCtor();
  if (!Ctor) return null;

  let ctx: AudioContext;
  try {
    ctx = new Ctor();
  } catch {
    return null;
  }

  let source: MediaElementAudioSourceNode;
  let sink: MediaStreamAudioDestinationNode;
  let listener: GainNode;
  let boostGain: GainNode;
  let compressor: DynamicsCompressorNode;
  try {
    source = ctx.createMediaElementSource(video);
    sink = ctx.createMediaStreamDestination();
    listener = ctx.createGain();
    boostGain = ctx.createGain();
    compressor = ctx.createDynamicsCompressor();
  } catch {
    void ctx.close?.().catch(() => {});
    return null;
  }

  // Grafo: source -> boostGain -> compressor -> listener -> destination
  // O sink de gravação (assistente) é ligado direto no source em acquireAudioCapture,
  // preservando a transcrição fiel mesmo com reforço ligado.
  listener.gain.value = 1;
  boostGain.gain.value = 1;
  // Limiter/compressor conservador para reduzir picos com ganho alto.
  compressor.threshold.value = -18;
  compressor.knee.value = 18;
  compressor.ratio.value = 6;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.25;

  source.connect(boostGain);
  boostGain.connect(compressor);
  compressor.connect(listener);
  listener.connect(ctx.destination);

  const pipeline: Pipeline = { ctx, source, sink, listener, boostGain, compressor, connected: false };
  pipelines.set(video, pipeline);
  return pipeline;
}

async function ensureRunning(ctx: AudioContext) {
  if (ctx.state === "running") return;
  if (typeof ctx.resume !== "function") return;
  try {
    await ctx.resume();
  } catch {
    // Sem gesto do usuário o navegador pode recusar; o próximo play tenta de novo.
  }
}

export function clampBoostGain(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_BOOST_GAIN, Math.max(1, value));
}

/**
 * Ativa/desativa reforço de clareza no elemento de vídeo.
 * Requer gesto do usuário em navegadores móveis (iOS) para resumir o AudioContext.
 * Retorna o estado aplicado ou null quando Web Audio não está disponível.
 */
export async function setAudioEnhancement(
  video: HTMLVideoElement,
  options: { enabled: boolean; gain?: number },
): Promise<AudioEnhancementState | null> {
  const pipeline = getPipeline(video);
  if (!pipeline) return null;
  await ensureRunning(pipeline.ctx);
  const gain = options.enabled ? clampBoostGain(options.gain ?? DEFAULT_BOOST_GAIN) : 1;
  pipeline.boostGain.gain.value = gain;
  return { enabled: options.enabled && gain > 1, gain };
}

export async function getAudioEnhancementState(video: HTMLVideoElement | null): Promise<AudioEnhancementState> {
  if (!video) return { enabled: false, gain: 1 };
  const pipeline = pipelines.get(video);
  if (!pipeline) return { enabled: false, gain: 1 };
  const gain = pipeline.boostGain.gain.value;
  return { enabled: gain > 1.01, gain };
}

/**
 * Adquire a melhor captura disponível. Quando `preferElement` é true e o
 * `captureStream()` devolve uma faixa de áudio, usa o caminho nativo; senão cai
 * para Web Audio. Lança apenas quando nenhum caminho consegue produzir áudio.
 */
export async function acquireAudioCapture(
  video: HTMLVideoElement,
  options: { preferElement?: boolean } = {},
): Promise<AudioCapture> {
  if (options.preferElement !== false && !forceWebAudioRequested()) {
    const capturable = video as CaptureVideo;
    const capture = capturable.captureStream?.bind(video) ?? capturable.mozCaptureStream?.bind(video);
    if (capture) {
      try {
        const stream = capture();
        if (stream.getAudioTracks().length > 0) {
          return {
            stream,
            mode: "element",
            release: () => stopTracks(stream),
            resume: async () => {},
          };
        }
        stopTracks(stream);
      } catch {
        // Cai para o Web Audio.
      }
    }
  }

  const pipeline = getPipeline(video);
  if (!pipeline) {
    throw new Error("Seu navegador não permite capturar o áudio do vídeo. O assistente não será ativado.");
  }

  await ensureRunning(pipeline.ctx);
  if (!pipeline.connected) {
    try {
      pipeline.source.connect(pipeline.sink);
      pipeline.connected = true;
    } catch {
      throw new Error("Seu navegador não conseguiu preparar a captura do áudio da aula.");
    }
  }

  return {
    stream: pipeline.sink.stream,
    mode: "webaudio",
    release: () => {
      if (!pipeline.connected) return;
      pipeline.connected = false;
      try {
        pipeline.source.disconnect(pipeline.sink);
      } catch {
        // Conexão já removida.
      }
    },
    resume: () => ensureRunning(pipeline.ctx),
  };
}
