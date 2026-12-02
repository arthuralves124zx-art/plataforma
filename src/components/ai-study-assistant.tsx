"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Captions,
  FileText,
  GraduationCap,
  Layers,
  Lightbulb,
  ListChecks,
  Loader2,
  Play,
  ScrollText,
  Sigma,
  Sparkles,
} from "lucide-react";
import { ApiRequestError, apiFetch, formatTime } from "@/lib/client/api";
import {
  CaptureTimeline,
  RATE_LIMIT_MESSAGE,
  canUseKeepalive,
  normalizeApiMimeType,
  pickAudioMimeType,
  uploadChunkWithRetry,
  type ChunkWindow,
  type UploadFailure,
} from "@/lib/ai-capture";
import { Badge, Button, Card } from "./ui";
import { cn } from "@/lib/cn";

type TranscriptSegment = {
  seq: number;
  startSec: number;
  endSec: number;
  text: string;
  isFinal?: boolean;
};

type StudyMaterial = {
  id: string;
  lessonId: string;
  status: string;
  model: string;
  summary: string | null;
  concepts: { term: string; definition: string }[] | null;
  formulas: { name: string; expression: string; when: string }[] | null;
  examPoints: string[] | null;
  review: string[] | null;
  flashcards: { front: string; back: string }[] | null;
};

type BundleResponse = {
  status: string;
  segments: TranscriptSegment[] | null;
  material: StudyMaterial | null;
};

type StartResponse = {
  cached?: boolean;
  status: string;
  sessionId?: string;
  chunkSec?: number;
  nextSeq?: number;
};

type ChunkResponse = {
  ok: boolean;
  status?: string;
  seq?: number;
  text?: string;
  segmentId?: string;
};

type FinishResponse = {
  cached?: boolean;
  status: string;
  reason?: string;
  material: StudyMaterial | null;
};

type CaptureStatus =
  | "idle"
  | "starting"
  | "recording"
  | "paused"
  | "finishing"
  | "completed"
  | "partial"
  | "error";

type StopReason = "manual" | "rotate" | "seek" | "ended" | "abandon" | "rate-limited";

type CapturableVideo = HTMLVideoElement & {
  captureStream?: () => MediaStream;
  mozCaptureStream?: () => MediaStream;
};

const MATERIAL_TABS = [
  { id: "summary", label: "Resumo", icon: FileText },
  { id: "concepts", label: "Conceitos", icon: Lightbulb },
  { id: "formulas", label: "Fórmulas", icon: Sigma },
  { id: "examPoints", label: "Pontos para provas", icon: ListChecks },
  { id: "review", label: "Revisão", icon: ScrollText },
  { id: "flashcards", label: "Flashcards", icon: Layers },
] as const;

type MaterialTab = (typeof MATERIAL_TABS)[number]["id"];

const SEEK_NOTICE = "Você pulou um trecho. O pedaço em andamento foi descartado; parte do salto pode não aparecer na transcrição.";
const DEFAULT_CHUNK_SEC = 30;

function detectCaptureSupport(): string | null {
  if (typeof window === "undefined") return null;
  if (typeof window.MediaRecorder === "undefined") {
    return "Seu navegador não suporta a gravação de áudio necessária (MediaRecorder). O assistente não será ativado.";
  }
  const media = window.HTMLVideoElement?.prototype as CapturableVideo | undefined;
  const canCapture = Boolean(media && (typeof media.captureStream === "function" || typeof media.mozCaptureStream === "function"));
  if (!canCapture) {
    return "Seu navegador não permite capturar o áudio do vídeo. O assistente não será ativado.";
  }
  if (typeof MediaRecorder.isTypeSupported === "function" && !pickAudioMimeType((type) => MediaRecorder.isTypeSupported(type))) {
    return "Seu navegador não suporta um formato de áudio compatível com a transcrição. O assistente não será ativado.";
  }
  return null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : "");
    };
    reader.onerror = () => reject(reader.error ?? new Error("Não foi possível ler o áudio gravado."));
    reader.readAsDataURL(blob);
  });
}

function startErrorMessage(error: ApiRequestError): string {
  if (error.status === 401) return "Sessão expirada. Entre novamente para usar o assistente.";
  if (error.status === 403) return "Sessão inválida. Recarregue a página e tente novamente.";
  if (error.status === 404) return "O assistente de estudos está desligado neste ambiente.";
  if (error.status === 409) return error.message || "Esta aula já está sendo processada. Tente novamente em instantes.";
  if (error.status === 429) return RATE_LIMIT_MESSAGE;
  if (error.status >= 500) return "O servidor não conseguiu iniciar a transcrição. Tente novamente em instantes.";
  return error.message || "Não foi possível iniciar o assistente.";
}

function finishNotice(reason?: string): string {
  if (reason === "missing_gemini_key") {
    return "Transcrição salva. O resumo fica pendente porque a chave do Gemini não está configurada neste ambiente.";
  }
  if (reason === "empty_transcript") {
    return "Nenhuma fala foi detectada nesta aula, então o material não pôde ser gerado.";
  }
  return "Transcrição salva, mas o material de estudo ainda não está completo.";
}

function mergeSegment(list: TranscriptSegment[], next: TranscriptSegment): TranscriptSegment[] {
  const existing = list.findIndex((item) => item.seq === next.seq);
  const updated = existing >= 0 ? list.map((item, index) => (index === existing ? next : item)) : [...list, next];
  return updated.sort((a, b) => a.seq - b.seq);
}

export function AiStudyAssistant({
  lessonId,
  videoRef,
}: {
  lessonId: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}) {
  const [supportIssue, setSupportIssue] = useState<string | null>(null);
  const [showConsent, setShowConsent] = useState(false);
  const [starting, setStarting] = useState(false);
  const [active, setActive] = useState(false);
  const [status, setStatus] = useState<CaptureStatus>("idle");
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [material, setMaterial] = useState<StudyMaterial | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(0);
  const [tab, setTab] = useState<MaterialTab>("summary");
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});

  const sessionIdRef = useRef<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const partsRef = useRef<Blob[]>([]);
  const mimeRef = useRef<string>("audio/webm");
  const apiMimeRef = useRef<string>("audio/webm");
  const timelineRef = useRef(new CaptureTimeline());
  const activeRef = useRef(false);
  const startingRef = useRef(false);
  const chunkSecRef = useRef(DEFAULT_CHUNK_SEC);
  const rateLimitedRef = useRef(false);
  const discardRef = useRef(false);
  const stopReasonRef = useRef<StopReason>("manual");
  const sendChainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(0);
  const finishingRef = useRef<Promise<void> | null>(null);
  const unloadRef = useRef(false);

  const startChunkRef = useRef<(startSec: number) => void>(() => {});
  const stopRecorderRef = useRef<(reason: StopReason, discard: boolean) => void>(() => {});
  const finishRef = useRef<() => Promise<void>>(() => Promise.resolve());

  function cleanupStream() {
    const stream = streamRef.current;
    streamRef.current = null;
    if (!stream) return;
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Faixa já encerrada pelo navegador.
      }
    }
  }

  async function refreshBundle() {
    try {
      const data = await apiFetch<BundleResponse>(`/api/ai/transcript?lessonId=${encodeURIComponent(lessonId)}`);
      if (Array.isArray(data.segments)) setSegments(data.segments);
      if (data.material && data.material.status === "completed") setMaterial(data.material);
    } catch {
      // O material principal já foi exibido pelo finish; a releitura é best-effort.
    }
  }

  function haltCapture() {
    activeRef.current = false;
    setActive(false);
    stopRecorderRef.current("manual", true);
    cleanupStream();
  }

  /**
   * Re-adquire a sessão após um 409 no chunk (lock expirado ou sessão
   * finalizada). O `start` não chama Groq; só renova o lock e devolve a sessão.
   */
  async function reacquireSession(): Promise<"retry" | "completed" | "stop"> {
    try {
      const data = await apiFetch<StartResponse>("/api/ai/transcript/start", {
        method: "POST",
        body: JSON.stringify({ lessonId, language: navigator.language || "pt-BR" }),
        keepalive: unloadRef.current,
      });

      if (data.cached || data.status === "completed") {
        sessionIdRef.current = null;
        haltCapture();
        setStatus("completed");
        setNotice("Esta aula já tem material de estudos.");
        await refreshBundle();
        return "completed";
      }
      if (!data.sessionId) {
        haltCapture();
        setStatus("partial");
        setError("O servidor não retomou a sessão de transcrição. Tente novamente.");
        return "stop";
      }

      sessionIdRef.current = data.sessionId;
      return "retry";
    } catch (err) {
      haltCapture();
      setStatus("partial");
      if (err instanceof ApiRequestError && err.status === 409) {
        setError("Outra pessoa está transcrevendo esta aula.");
      } else {
        setError(err instanceof Error ? err.message : "Não foi possível retomar a transcrição.");
      }
      return "stop";
    }
  }

  function enqueueChunk(chunk: ChunkWindow, blob: Blob) {
    const sessionId = sessionIdRef.current;
    if (!sessionId || rateLimitedRef.current) return;

    pendingRef.current += 1;
    setPending(pendingRef.current);
    const mimeType = normalizeApiMimeType(blob.type || apiMimeRef.current);

    const task = async () => {
      let bestEffort = false;
      let stopped = false;
      try {
        // A sessão pode ter sido encerrada/trocada enquanto este envio esperava
        // na fila (409, conclusão ou rate limit).
        if (!sessionIdRef.current || !activeRef.current || rateLimitedRef.current) return;
        const audioBase64 = await blobToBase64(blob);
        if (!audioBase64) throw new Error("O trecho de áudio ficou vazio. Ele não foi enviado.");

        const buildBody = () =>
          JSON.stringify({
            lessonId,
            sessionId: sessionIdRef.current,
            seq: chunk.seq,
            startSec: chunk.startSec,
            endSec: chunk.endSec,
            audioBase64,
            mimeType,
          });

        const sendChunk = () => {
          const body = buildBody();
          const payloadBytes = new TextEncoder().encode(body).length;
          // Acima de ~60 KiB o navegador rejeita keepalive. Enviamos sem ele e
          // aceitamos perder os últimos segundos se a página descarregar.
          bestEffort = unloadRef.current && !canUseKeepalive(payloadBytes);
          return apiFetch<ChunkResponse>("/api/ai/transcript/chunk", {
            method: "POST",
            body,
            keepalive: unloadRef.current && canUseKeepalive(payloadBytes),
          });
        };

        let reacquired = false;
        const result = await uploadChunkWithRetry<ChunkResponse>({
          send: async () => {
            try {
              return await sendChunk();
            } catch (err) {
              // 409 em chunk normalmente significa lock expirado. Re-adquire a
              // sessão UMA vez e reenvia o mesmo seq (upsert idempotente).
              if (err instanceof ApiRequestError && err.status === 409 && !reacquired) {
                reacquired = true;
                const outcome = await reacquireSession();
                if (outcome === "retry") return await sendChunk();
                stopped = true;
              }
              throw err;
            }
          },
          statusOf: (err) => (err instanceof ApiRequestError ? err.status : 0),
        });

        if (!result.ok) {
          if (bestEffort || stopped) return;
          handleUploadFailure(result.failure);
          return;
        }

        const data = result.value;
        if (data.text && data.text.trim()) {
          setSegments((current) =>
            mergeSegment(current, {
              seq: chunk.seq,
              startSec: chunk.startSec,
              endSec: chunk.endSec,
              text: data.text!.trim(),
              isFinal: true,
            }),
          );
        }
        setError((current) => (current === RATE_LIMIT_MESSAGE ? current : ""));
      } catch (err) {
        if (bestEffort || stopped) return;
        setError(err instanceof Error ? err.message : "Não foi possível enviar um trecho de áudio.");
      } finally {
        pendingRef.current = Math.max(0, pendingRef.current - 1);
        setPending(pendingRef.current);
      }
    };

    sendChainRef.current = sendChainRef.current.then(task, task);
  }

  function handleUploadFailure(failure: UploadFailure) {
    if (failure.kind === "rate_limit") {
      rateLimitedRef.current = true;
      setError(RATE_LIMIT_MESSAGE);
      setStatus("partial");
      stopRecorderRef.current("rate-limited", true);
      activeRef.current = false;
      setActive(false);
      cleanupStream();
      return;
    }
    setError(failure.message);
  }

  function startChunk(startSec: number) {
    if (!activeRef.current || rateLimitedRef.current) return;
    if (recorderRef.current) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;

    const audioTracks = stream.getAudioTracks().filter((track) => track.readyState === "live");
    if (audioTracks.length === 0) {
      setStatus("error");
      setError("A faixa de áudio do vídeo não está mais disponível. Encerre e recarregue a página.");
      return;
    }

    const anchored = timelineRef.current.anchor(startSec);
    const audioStream = new MediaStream(audioTracks);

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(audioStream, {
        mimeType: mimeRef.current,
        audioBitsPerSecond: 64_000,
      });
    } catch {
      try {
        recorder = new MediaRecorder(audioStream);
      } catch {
        setStatus("error");
        setError("Seu navegador não conseguiu iniciar a gravação do áudio da aula.");
        return;
      }
    }

    partsRef.current = [];
    discardRef.current = false;
    stopReasonRef.current = "manual";

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) partsRef.current.push(event.data);
    };
    recorder.onerror = () => {
      setError("Ocorreu uma falha ao gravar o áudio da aula. A transcrição pode ficar incompleta.");
    };
    recorder.onstop = () => {
      const reason = stopReasonRef.current;
      const discarded = discardRef.current;
      const currentVideo = videoRef.current;
      const endedAt = currentVideo ? currentVideo.currentTime : anchored;

      let closed: ChunkWindow | null = null;
      if (reason === "ended" || reason === "abandon") {
        closed = timelineRef.current.end(endedAt);
      } else if (!discarded) {
        closed = timelineRef.current.close(endedAt);
      }

      const blob = discarded ? null : new Blob(partsRef.current, { type: mimeRef.current || "audio/webm" });
      partsRef.current = [];
      recorderRef.current = null;
      discardRef.current = false;
      stopReasonRef.current = "manual";

      if (closed && blob && blob.size > 0) enqueueChunk(closed, blob);

      if (reason === "ended" || reason === "abandon") {
        void finishRef.current();
        return;
      }
      if (reason === "rate-limited") {
        cleanupStream();
        return;
      }
      if (activeRef.current && currentVideo && !currentVideo.paused && !currentVideo.ended) {
        startChunkRef.current(timelineRef.current.startSec ?? endedAt);
      }
    };

    recorderRef.current = recorder;
    try {
      recorder.start();
    } catch {
      recorderRef.current = null;
      setStatus("error");
      setError("Seu navegador não conseguiu iniciar a gravação do áudio da aula.");
      return;
    }
    if (video.paused) {
      try {
        recorder.pause();
      } catch {
        // Se não for possível pausar, o trecho fica curto e será descartado.
      }
    }
  }

  function stopRecorder(reason: StopReason, discard: boolean) {
    const recorder = recorderRef.current;
    if (!recorder) {
      if (reason === "ended" || reason === "abandon") void finishRef.current();
      return;
    }
    stopReasonRef.current = reason;
    if (discard) discardRef.current = true;
    if (recorder.state === "inactive") {
      // stop() já foi pedido; só atualizamos a intenção para o onstop.
      return;
    }
    try {
      recorder.stop();
    } catch {
      setError("Não foi possível encerrar a gravação deste trecho.");
    }
  }

  function finishSession(): Promise<void> {
    if (finishingRef.current) return finishingRef.current;
    const sessionId = sessionIdRef.current;
    if (!sessionId) return Promise.resolve();

    const task = (async () => {
      setStatus("finishing");
      try {
        await sendChainRef.current;
        if (rateLimitedRef.current) {
          setStatus("partial");
          setNotice(RATE_LIMIT_MESSAGE);
          return;
        }

        const data = await apiFetch<FinishResponse>("/api/ai/transcript/finish", {
          method: "POST",
          body: JSON.stringify({ lessonId, sessionId }),
          keepalive: unloadRef.current,
        });

        if (data.status === "completed" && data.material) {
          setMaterial(data.material);
          setStatus("completed");
          setNotice("Material de estudos pronto.");
        } else {
          setStatus("partial");
          setNotice(finishNotice(data.reason));
        }
        await refreshBundle();
      } catch (err) {
        if (err instanceof ApiRequestError && err.status === 429) {
          rateLimitedRef.current = true;
          setStatus("partial");
          setNotice(RATE_LIMIT_MESSAGE);
        } else {
          setStatus("partial");
          setError(err instanceof Error ? err.message : "Não foi possível gerar o material agora.");
        }
      } finally {
        activeRef.current = false;
        setActive(false);
        cleanupStream();
      }
    })();

    finishingRef.current = task.finally(() => {
      finishingRef.current = null;
    });
    return finishingRef.current;
  }

  function stopAndFinish() {
    if (!activeRef.current) return;
    setStatus("finishing");
    stopRecorder("ended", false);
    if (!recorderRef.current) void finishRef.current();
  }

  async function activate() {
    if (startingRef.current || activeRef.current) return;
    startingRef.current = true;
    // O try/finally externo garante que startingRef volte a false em TODOS os
    // caminhos, inclusive nos retornos antecipados (supportIssue/player ausente)
    // e em exceções, sem deixar o botão travado.
    try {
      setShowConsent(false);
      setError("");
      setNotice("");
      if (supportIssue) {
        setError(supportIssue);
        return;
      }
      const video = videoRef.current;
      if (!video) {
        setError("O player ainda não está pronto. Aguarde o vídeo carregar e tente novamente.");
        return;
      }

      setStarting(true);
      setStatus("starting");
      const capturable = video as CapturableVideo;
      const capture = capturable.captureStream?.bind(video) ?? capturable.mozCaptureStream?.bind(video);
      if (!capture) throw new Error("Seu navegador não permite capturar o áudio do vídeo.");

      const stream = capture();
      if (stream.getAudioTracks().length === 0) {
        throw new Error("Este vídeo não expôs uma faixa de áudio. O assistente não pode ser ativado.");
      }
      streamRef.current = stream;

      const mime = typeof MediaRecorder.isTypeSupported === "function"
        ? pickAudioMimeType((type) => MediaRecorder.isTypeSupported(type))
        : pickAudioMimeType();
      if (!mime) throw new Error("Seu navegador não suporta um formato de áudio compatível com a transcrição.");
      mimeRef.current = mime;
      apiMimeRef.current = normalizeApiMimeType(mime);

      const data = await apiFetch<StartResponse>("/api/ai/transcript/start", {
        method: "POST",
        body: JSON.stringify({ lessonId, language: navigator.language || "pt-BR" }),
      });

      if (data.cached || data.status === "completed") {
        setStatus("completed");
        setNotice("Esta aula já tem material de estudos.");
        await refreshBundle();
        cleanupStream();
        return;
      }
      if (!data.sessionId) throw new Error("O servidor não iniciou a sessão de transcrição.");

      sessionIdRef.current = data.sessionId;
      const requested = Number(data.chunkSec);
      chunkSecRef.current = Number.isFinite(requested) && requested >= 5 && requested <= 120 ? requested : DEFAULT_CHUNK_SEC;
      const requestedSeq = Number(data.nextSeq);
      const initialSeq = Number.isFinite(requestedSeq) && requestedSeq >= 0 ? Math.floor(requestedSeq) : 0;
      timelineRef.current = new CaptureTimeline();
      const start = timelineRef.current.begin(video.currentTime, initialSeq);

      activeRef.current = true;
      rateLimitedRef.current = false;
      unloadRef.current = false;
      setActive(true);
      setStatus(video.paused ? "paused" : "recording");
      startChunk(start);
    } catch (err) {
      cleanupStream();
      activeRef.current = false;
      setActive(false);
      setStatus("error");
      setError(
        err instanceof ApiRequestError
          ? startErrorMessage(err)
          : err instanceof Error
            ? err.message
            : "Não foi possível ativar o assistente.",
      );
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }

  function jumpTo(seconds: number) {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, seconds);
    void video.play().catch(() => {});
  }

  // Mantém as referências de função atualizadas para listeners/onstop antigos.
  useEffect(() => {
    startChunkRef.current = startChunk;
    stopRecorderRef.current = stopRecorder;
    finishRef.current = finishSession;
  });

  useEffect(() => {
    setSupportIssue(detectCaptureSupport());
  }, []);

  // Carrega transcrição/material já existentes (sem chamar IA).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await apiFetch<BundleResponse>(`/api/ai/transcript?lessonId=${encodeURIComponent(lessonId)}`);
        if (cancelled) return;
        if (Array.isArray(data.segments)) setSegments(data.segments);
        if (data.material && data.material.status === "completed") {
          setMaterial(data.material);
          setStatus("completed");
          return;
        }
        if (data.status === "completed") {
          setStatus("completed");
        } else if (data.status !== "idle" && Array.isArray(data.segments) && data.segments.length > 0) {
          // A mensagem de transcrição parcial fica no parágrafo contextual abaixo
          // do botão (fora do consentimento) para não duplicar o aviso.
          setStatus("partial");
        }
      } catch {
        // Sem estado prévio: o botão de ativar continua disponível.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lessonId]);

  // Ponte com o player: só escuta enquanto o assistente está ativo.
  useEffect(() => {
    if (!active) return;
    const video = videoRef.current;
    if (!video) return;

    const onPlay = () => {
      timelineRef.current.resume();
      setStatus("recording");
      const recorder = recorderRef.current;
      if (!recorder || recorder.state === "inactive") {
        startChunkRef.current(timelineRef.current.startSec ?? video.currentTime);
      } else if (recorder.state === "paused") {
        try {
          recorder.resume();
        } catch {
          startChunkRef.current(timelineRef.current.startSec ?? video.currentTime);
        }
      }
    };

    const onPause = () => {
      timelineRef.current.pause();
      setStatus("paused");
      const recorder = recorderRef.current;
      if (recorder && recorder.state === "recording") {
        try {
          recorder.pause();
        } catch {
          // O próximo play tenta retomar.
        }
      }
    };

    const onSeeked = () => {
      if (!activeRef.current) return;
      const recorder = recorderRef.current;
      if (!recorder) {
        const anchor = timelineRef.current.seek(video.currentTime);
        if (!video.paused && !video.ended) startChunkRef.current(anchor.startSec);
        return;
      }
      const result = timelineRef.current.seek(video.currentTime);
      if (result.discarded) setNotice(SEEK_NOTICE);
      stopRecorderRef.current("seek", true);
    };

    const onEnded = () => {
      if (!activeRef.current) return;
      setStatus("finishing");
      stopRecorderRef.current("ended", false);
    };

    const onVisibility = () => {
      if (document.visibilityState !== "hidden" || !activeRef.current) return;
      const recorder = recorderRef.current;
      // Checkpoint: fecha e envia o trecho atual; se o vídeo seguir tocando,
      // o onstop reabre a gravação em outro trecho.
      if (recorder && recorder.state === "recording" && !video.paused) {
        stopRecorderRef.current("rotate", false);
      }
    };

    const onPageHide = () => {
      if (!activeRef.current) return;
      unloadRef.current = true;
      stopRecorderRef.current("abandon", false);
    };

    const timer = window.setInterval(() => {
      if (!activeRef.current || rateLimitedRef.current) return;
      const recorder = recorderRef.current;
      if (!recorder || recorder.state !== "recording" || video.paused) return;
      if (timelineRef.current.shouldRotate(video.currentTime, chunkSecRef.current)) {
        stopRecorderRef.current("rotate", false);
      }
    }, 1000);

    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("ended", onEnded);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onPageHide);

    return () => {
      window.clearInterval(timer);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("ended", onEnded);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onPageHide);
    };
  }, [active, videoRef]);

  // Abandono real (sair da página/trocar de aula): fecha e tenta finalizar.
  useEffect(() => {
    return () => {
      if (activeRef.current) {
        unloadRef.current = true;
        stopRecorderRef.current("abandon", false);
      } else {
        cleanupStream();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const continuing = status === "partial" && !material;
  const canActivate = !active && !material && (status === "idle" || status === "error" || status === "partial");
  const statusTone = status === "completed"
    ? "green"
    : status === "partial"
      ? "amber"
      : status === "error"
        ? "red"
        : status === "recording"
          ? "aqua"
          : "neutral";

  return (
    <Card className="overflow-hidden" aria-live="polite">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-surface-border p-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-brand-500/25 bg-brand-500/10 text-brand-300">
            <GraduationCap className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 font-display text-sm font-bold">
              Assistente de Estudos
              {active && (
                <span
                  className={cn(
                    "inline-block h-2 w-2 rounded-full",
                    status === "recording" ? "animate-pulse bg-emerald-400" : "bg-amber-400",
                  )}
                  aria-hidden
                />
              )}
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
              Transcreve a aula enquanto o vídeo toca e monta resumo, conceitos, fórmulas e flashcards.
            </p>
          </div>
        </div>
        <StatusBadge status={status} active={active} pending={pending} tone={statusTone} />
      </div>

      <div className="space-y-4 p-4">
        {supportIssue && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{supportIssue}</span>
          </div>
        )}

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div className="rounded-xl border border-brand-500/30 bg-brand-500/10 px-4 py-3 text-sm text-brand-100">
            {notice}
          </div>
        )}

        {canActivate && !showConsent && (
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => setShowConsent(true)} disabled={Boolean(supportIssue)}>
              <Sparkles className="h-4 w-4" /> {continuing ? "Continuar transcrição" : "Ativar Assistente"}
            </Button>
            <p className="text-xs text-ink-muted">O áudio só é enviado enquanto a aula estiver tocando.</p>
          </div>
        )}

        {canActivate && showConsent && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-100">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <AlertCircle className="h-4 w-4" /> Antes de ativar
            </p>
            {continuing && (
              <p className="mt-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs leading-relaxed text-amber-100">
                Esta aula já tem uma transcrição parcial
                {segments.length > 0 ? ` (${segments.length} trecho${segments.length > 1 ? "s" : ""})` : ""}. Ao
                continuar, os novos trechos serão adicionados sem apagar os já salvos.
              </p>
            )}
            <p className="mt-2 text-xs leading-relaxed text-amber-100/85">
              O áudio desta aula será enviado a serviços externos no modo gratuito: Groq para transcrever o
              áudio e Google Gemini para gerar o resumo. Use apenas com conteúdo de estudo que não seja
              confidencial. Você pode encerrar a qualquer momento; o que já foi transcrito continua salvo.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void activate()} loading={starting}>
                {continuing ? "Continuar" : "Ativar"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setShowConsent(false)}>
                Cancelar
              </Button>
            </div>
          </div>
        )}

        {active && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={statusTone}>
              {pending > 0 && <Loader2 className="h-3 w-3 animate-spin" />}
              {status === "finishing"
                ? "Gerando material…"
                : pending > 0
                  ? `Processando ${pending} trecho${pending > 1 ? "s" : ""}…`
                  : status === "recording"
                    ? "Gravando o áudio da aula"
                    : status === "paused"
                      ? "Pausado junto com o vídeo"
                      : "Transcrição ativa"}
            </Badge>
            <Button
              size="sm"
              variant="ghost"
              onClick={stopAndFinish}
              disabled={status === "finishing"}
            >
              Encerrar e gerar material
            </Button>
          </div>
        )}

        {active && (
          <p className="text-[11px] leading-relaxed text-ink-faint">
            Pausar o vídeo pausa o envio. Ao pular um trecho, o pedaço em andamento é descartado para não
            gravar áudio com horário errado. Ao terminar o vídeo, o material é gerado automaticamente.
          </p>
        )}

        {!active && status === "partial" && !material && !showConsent && (
          <p className="text-xs leading-relaxed text-ink-muted">
            A transcrição desta aula ficou parcial. O conteúdo já salvo aparece abaixo; use “Continuar
            transcrição” para complementá-lo a partir do próximo trecho, sem apagar o que já existe.
          </p>
        )}

        {(active || segments.length > 0) && (
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 font-display text-xs font-bold text-ink">
                <Captions className="h-3.5 w-3.5 text-brand-300" /> Transcrição
              </h3>
              <span className="text-[10px] text-ink-faint">
                {segments.length > 0 ? `${segments.length} trecho${segments.length > 1 ? "s" : ""}` : "aguardando fala"}
              </span>
            </div>
            {segments.length === 0 ? (
              <p className="rounded-xl border border-dashed border-surface-border px-4 py-6 text-center text-xs text-ink-muted">
                {active
                  ? "Assim que houver fala, os primeiros trechos aparecem aqui."
                  : "Nenhum trecho transcrito ainda."}
              </p>
            ) : (
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {segments.map((segment) => (
                  <div
                    key={`${segment.seq}-${segment.startSec}`}
                    className="flex items-start gap-2.5 rounded-lg border border-surface-border bg-canvas/40 p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => jumpTo(segment.startSec)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-brand-500/25 bg-brand-500/10 px-2 py-0.5 text-[10px] font-bold text-brand-200 transition hover:bg-brand-500/20"
                      title={`Ir para ${formatTime(segment.startSec)}`}
                    >
                      <Play className="h-2.5 w-2.5" /> Ir para {formatTime(segment.startSec)}
                    </button>
                    <p className="min-w-0 text-xs leading-relaxed text-ink">{segment.text}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {material && (
          <div>
            <div className="mb-3 flex flex-wrap gap-1.5 border-t border-surface-border pt-4">
              {MATERIAL_TABS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition",
                      tab === item.id
                        ? "border-brand-500/50 bg-brand-500/15 text-brand-200"
                        : "border-surface-border text-ink-muted hover:border-brand-500/30 hover:text-ink",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" /> {item.label}
                  </button>
                );
              })}
            </div>
            <MaterialSection material={material} tab={tab} revealed={revealed} setRevealed={setRevealed} />
          </div>
        )}

        {status === "completed" && !material && (
          <p className="text-xs text-ink-muted">
            O material desta aula já foi gerado, mas não foi retornado pelo servidor. Recarregue a página.
          </p>
        )}
      </div>
    </Card>
  );
}

function StatusBadge({
  status,
  active,
  pending,
  tone,
}: {
  status: CaptureStatus;
  active: boolean;
  pending: number;
  tone: "brand" | "aqua" | "green" | "amber" | "red" | "neutral";
}) {
  if (!active && status === "idle") {
    return <Badge tone="neutral">Opcional</Badge>;
  }
  const label = pending > 0
    ? "Processando…"
    : status === "starting"
      ? "Iniciando…"
      : status === "recording"
        ? "Gravando"
        : status === "paused"
          ? "Pausado"
          : status === "finishing"
            ? "Gerando material…"
            : status === "completed"
              ? "Material pronto"
              : status === "partial"
                ? "Parcial"
                : status === "error"
                  ? "Indisponível"
                  : "Pronto";
  return (
    <Badge tone={tone}>
      {(pending > 0 || status === "finishing" || status === "starting") && <Loader2 className="h-3 w-3 animate-spin" />}
      {label}
    </Badge>
  );
}

function EmptySection({ children }: { children: string }) {
  return <p className="text-xs text-ink-muted">{children}</p>;
}

function MaterialSection({
  material,
  tab,
  revealed,
  setRevealed,
}: {
  material: StudyMaterial;
  tab: MaterialTab;
  revealed: Record<number, boolean>;
  setRevealed: React.Dispatch<React.SetStateAction<Record<number, boolean>>>;
}) {
  if (tab === "summary") {
    return material.summary ? (
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{material.summary}</p>
    ) : (
      <EmptySection>O resumo não foi retornado.</EmptySection>
    );
  }

  if (tab === "concepts") {
    const concepts = material.concepts ?? [];
    return concepts.length === 0 ? (
      <EmptySection>Nenhum conceito destacado nesta aula.</EmptySection>
    ) : (
      <dl className="space-y-2.5">
        {concepts.map((concept) => (
          <div key={`${concept.term}-${concept.definition.slice(0, 24)}`} className="rounded-xl border border-surface-border bg-canvas/40 p-3">
            <dt className="text-xs font-bold text-brand-200">{concept.term}</dt>
            <dd className="mt-1 text-xs leading-relaxed text-ink">{concept.definition}</dd>
          </div>
        ))}
      </dl>
    );
  }

  if (tab === "formulas") {
    const formulas = material.formulas ?? [];
    return formulas.length === 0 ? (
      <EmptySection>Nenhuma fórmula destacada nesta aula.</EmptySection>
    ) : (
      <div className="space-y-2.5">
        {formulas.map((formula) => (
          <div key={`${formula.name}-${formula.expression.slice(0, 24)}`} className="rounded-xl border border-surface-border bg-canvas/40 p-3">
            <p className="text-xs font-bold text-brand-200">{formula.name}</p>
            <code className="mt-1.5 block overflow-x-auto rounded-lg bg-black/30 px-3 py-2 text-xs text-aqua-200">
              {formula.expression}
            </code>
            {formula.when && <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">{formula.when}</p>}
          </div>
        ))}
      </div>
    );
  }

  if (tab === "examPoints") {
    const points = material.examPoints ?? [];
    return points.length === 0 ? (
      <EmptySection>Nenhum ponto de prova destacado.</EmptySection>
    ) : (
      <ul className="space-y-2">
        {points.map((point) => (
          <li key={point} className="flex items-start gap-2 text-xs leading-relaxed text-ink">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-400" />
            {point}
          </li>
        ))}
      </ul>
    );
  }

  if (tab === "review") {
    const review = material.review ?? [];
    return review.length === 0 ? (
      <EmptySection>Nenhuma sugestão de revisão.</EmptySection>
    ) : (
      <ol className="space-y-2">
        {review.map((item, index) => (
          <li key={`${index}-${item.slice(0, 24)}`} className="flex items-start gap-2 text-xs leading-relaxed text-ink">
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-500/15 text-[10px] font-bold text-brand-200">
              {index + 1}
            </span>
            {item}
          </li>
        ))}
      </ol>
    );
  }

  const flashcards = material.flashcards ?? [];
  return flashcards.length === 0 ? (
    <EmptySection>Nenhum flashcard gerado.</EmptySection>
  ) : (
    <div className="grid gap-2 sm:grid-cols-2">
      {flashcards.map((card, index) => {
        const open = Boolean(revealed[index]);
        return (
          <button
            key={`${index}-${card.front.slice(0, 24)}`}
            type="button"
            onClick={() => setRevealed((current) => ({ ...current, [index]: !open }))}
            className={cn(
              "min-h-24 rounded-xl border p-3 text-left transition",
              open ? "border-brand-500/40 bg-brand-500/10" : "border-surface-border bg-canvas/40 hover:border-brand-500/30",
            )}
            aria-expanded={open}
          >
            <p className="text-xs font-semibold text-ink">{card.front}</p>
            {open ? (
              <p className="mt-2 text-xs leading-relaxed text-brand-100">{card.back}</p>
            ) : (
              <p className="mt-2 text-[10px] uppercase tracking-wide text-ink-faint">Toque para revelar</p>
            )}
          </button>
        );
      })}
    </div>
  );
}
