"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Captions,
  GraduationCap,
  Loader2,
  Play,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { ApiRequestError, apiFetch, formatTime } from "@/lib/client/api";
import {
  CaptureTimeline,
  RATE_LIMIT_MESSAGE,
  canUseKeepalive,
  normalizeApiMimeType,
  pickAudioMimeType,
  planCapture,
  uploadChunkWithRetry,
  type CaptureEnvironment,
  type ChunkWindow,
  type UploadFailure,
} from "@/lib/ai-capture";
import {
  acquireAudioCapture,
  canUseWebAudioCapture,
  forceWebAudioRequested,
  hasElementCapture,
  type AudioCapture,
} from "@/lib/audio-capture";
import { Badge, Button, Card } from "./ui";
import { cn } from "@/lib/cn";
import { MaterialPanel } from "./study-material/material-panel";
import { LessonQuestionStatus } from "./lesson-question-status";
import type {
  MaterialResponse,
  StudyMaterialView,
  TranscriptBundleResponse,
  TranscriptSegmentView,
} from "./study-material/material-types";

type StudyMaterial = StudyMaterialView;

type BundleResponse = TranscriptBundleResponse & {
  segments: TranscriptSegmentView[] | null;
  lessonDurationSec?: number | null;
  analyzedUntilSec?: number | null;
  materialCoverage?: { start: number; end: number }[];
  pendingSegmentCount?: number;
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
  mode?: "full" | "continued" | "no_new_content" | "cached" | string;
  status: string;
  reason?: string;
  stale?: boolean;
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

const SEEK_NOTICE = "Você pulou um trecho. O pedaço em andamento foi descartado; parte do salto pode não aparecer na transcrição.";
const DEFAULT_CHUNK_SEC = 30;

function captureEnvironment(): CaptureEnvironment {
  const hasMediaRecorder = typeof window !== "undefined" && typeof window.MediaRecorder !== "undefined";
  const hasSupportedMime =
    hasMediaRecorder &&
    (typeof MediaRecorder.isTypeSupported !== "function" ||
      Boolean(pickAudioMimeType((type) => MediaRecorder.isTypeSupported(type))));
  return {
    hasMediaRecorder,
    hasElementCapture: hasElementCapture(),
    hasWebAudioCapture: canUseWebAudioCapture(),
    hasSupportedMime,
    forceWebAudio: forceWebAudioRequested(),
  };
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

function updateMaterialErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.status === 401) return "Sessão expirada. Entre novamente para atualizar o material.";
    if (error.status === 409) return error.message || "O material já está sendo processado. Tente novamente em instantes.";
    if (error.status === 429) return RATE_LIMIT_MESSAGE;
    if (error.status === 503) return error.message;
    if (error.status === 504) return "A geração demorou demais. Tente novamente.";
    if (error.status >= 500) return "Não foi possível atualizar o material agora. Tente novamente em instantes.";
    return error.message;
  }
  return error instanceof Error ? error.message : "Não foi possível atualizar o material.";
}

function finishNotice(reason?: string): string {
  if (reason === "missing_gemini_key") {
    return "Transcrição salva. O material fica pendente porque a chave do Gemini não está configurada neste ambiente.";
  }
  if (reason === "empty_transcript") {
    return "Nenhuma fala foi detectada nesta aula, então o material não pôde ser gerado.";
  }
  return "Transcrição salva, mas o material de estudo ainda não está completo.";
}

function mergeSegment(list: TranscriptSegmentView[], next: TranscriptSegmentView): TranscriptSegmentView[] {
  const existing = list.findIndex((item) => item.seq === next.seq);
  const updated = existing >= 0 ? list.map((item, index) => (index === existing ? next : item)) : [...list, next];
  return updated.sort((a, b) => a.seq - b.seq);
}

function formatMaterialDate(material: StudyMaterial): string {
  const generated = material.meta?.generatedAt ? new Date(material.meta.generatedAt) : null;
  // Materiais legados usam a época Unix como sentinela; nesse caso mostramos a data real de atualização.
  const isLegacySentinel = generated ? generated.getTime() <= 0 : true;
  const date = isLegacySentinel ? new Date(material.updatedAt) : generated;
  if (!date || Number.isNaN(date.getTime()) || date.getTime() <= 0) return "Material salvo";
  return `Gerada em ${date.toLocaleString("pt-BR")}`;
}

function hasMaterialContent(material: StudyMaterial | null | undefined): material is StudyMaterial {
  return Boolean(material && (material.summary || material.mindMap || material.concepts?.length));
}

function materialCoverageSeconds(material: StudyMaterial | null | undefined): number {
  const coverage = material?.meta?.coverage ?? [];
  return coverage.reduce((total, range) => total + Math.max(0, range.end - range.start), 0);
}

function materialAnalyzedUntil(material: StudyMaterial | null | undefined): number {
  const coverage = material?.meta?.coverage ?? [];
  return coverage.reduce((furthest, range) => Math.max(furthest, range.end), 0);
}

/** Considera o resumo completo quando a cobertura chega a ~95% da aula. */
function materialCoversLesson(material: StudyMaterial | null | undefined, durationSec: number | null): boolean {
  if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 0) return true;
  return materialCoverageSeconds(material) >= durationSec * 0.95;
}

export function AiStudyAssistant({
  lessonId,
  lessonTitle,
  videoRef,
}: {
  lessonId: string;
  lessonTitle: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}) {
  const [supportIssue, setSupportIssue] = useState<string | null>(null);
  const [showConsent, setShowConsent] = useState(false);
  const [showRestart, setShowRestart] = useState(false);
  const [starting, setStarting] = useState(false);
  const [active, setActive] = useState(false);
  const [status, setStatus] = useState<CaptureStatus>("idle");
  const [segments, setSegments] = useState<TranscriptSegmentView[]>([]);
  const [material, setMaterial] = useState<StudyMaterial | null>(null);
  const [stale, setStale] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(0);
  const [lessonDurationSec, setLessonDurationSec] = useState<number | null>(null);
  const [analyzedUntilSec, setAnalyzedUntilSec] = useState<number | null>(null);
  const [pendingNewSegments, setPendingNewSegments] = useState(0);

  const sessionIdRef = useRef<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureRef = useRef<AudioCapture | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const partsRef = useRef<Blob[]>([]);
  const mimeRef = useRef<string>("audio/webm");
  const apiMimeRef = useRef<string>("audio/webm");
  const timelineRef = useRef(new CaptureTimeline());
  const activeRef = useRef(false);
  const startingRef = useRef(false);
  const chunkSecRef = useRef(DEFAULT_CHUNK_SEC);
  const rateLimitedRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    const capture = captureRef.current;
    captureRef.current = null;
    streamRef.current = null;
    // No Web Audio o release só desconecta o destino de gravação: o áudio
    // continua saindo no player. No captureStream as faixas são encerradas.
    capture?.release();
  }

  function applyBundle(data: BundleResponse) {
    if (Array.isArray(data.segments)) setSegments(data.segments);
    if (hasMaterialContent(data.material)) setMaterial(data.material);
    setStale(Boolean(data.stale));
    setLessonDurationSec(typeof data.lessonDurationSec === "number" ? data.lessonDurationSec : null);
    setAnalyzedUntilSec(typeof data.analyzedUntilSec === "number" ? data.analyzedUntilSec : null);
    setPendingNewSegments(Number(data.pendingSegmentCount) || 0);
    if (data.status === "completed" && !data.stale) {
      setStatus("completed");
    } else if (hasMaterialContent(data.material) || data.status === "partial") {
      setStatus("partial");
    }
  }

  async function refreshBundle() {
    try {
      const data = await apiFetch<BundleResponse>(`/api/ai/transcript?lessonId=${encodeURIComponent(lessonId)}`);
      applyBundle(data);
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
              id: data.segmentId,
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
      clearRetryTimer();
      rateLimitedRef.current = true;
      setError(RATE_LIMIT_MESSAGE);
      setStatus("partial");
      stopRecorderRef.current("rate-limited", true);
      activeRef.current = false;
      setActive(false);
      cleanupStream();
      // Retry automático respeitando o retryAfterMs informado pelo servidor
      const delayMs = 15_000;
      setNotice(`Cota esgotada. Retentando automaticamente em ${Math.ceil(delayMs / 1000)}s…`);
      retryTimerRef.current = setTimeout(() => {
        rateLimitedRef.current = false;
        setError("");
        setNotice("");
        // Reativa a sessão automaticamente se houver sessão ativa
        if (sessionIdRef.current) {
          void activate();
        }
      }, delayMs);
      return;
    }
    setError(failure.message);
  }

  function clearRetryTimer() {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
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

    // O Safari pode escolher um container diferente do pedido (ex.: audio/mp4)
    // e o blob real precisa manter esse tipo até o envio.
    if (recorder.mimeType) mimeRef.current = recorder.mimeType;

    partsRef.current = [];
    discardRef.current = false;
    stopReasonRef.current = "manual";

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) partsRef.current.push(event.data);
      // `setInterval` é suspenso em aba em segundo plano; os eventos de dados
      // continuam chegando. Rotacionar aqui evita um único blob de 20+ minutos
      // (que estoura o limite do Whisper e transcreve só o começo).
      const current = videoRef.current;
      if (current && activeRef.current && timelineRef.current.shouldRotate(current.currentTime, chunkSecRef.current)) {
        stopRecorderRef.current("rotate", false);
      }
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
      // Timeslice de 1s: no Safari o blob único do stop() às vezes sai sem
      // finalização e o Whisper transcreve só o começo. O WebKit também usa
      // start(1000) nos exemplos oficiais de gravação.
      recorder.start(1000);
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

        if (data.material) setMaterial(data.material);
        setStale(Boolean(data.stale));
        if (data.status === "completed" && data.material) {
          setStatus("completed");
          setNotice(
            data.mode === "continued"
              ? "Resumo complementado com os trechos novos. Todo o conteúdo anterior foi preservado."
              : data.mode === "no_new_content"
                ? "Nenhum trecho novo encontrado. O resumo atual foi preservado."
                : "Apostila gerada com resumo, conceitos, fórmulas, mapa mental e flashcards.",
          );
        } else {
          setStatus("partial");
          setNotice(
            data.mode === "continued"
              ? "Resumo complementado com os trechos novos, preservando o conteúdo anterior. Ainda faltam trechos para cobrir a aula inteira — use “Continuar resumo” para seguir."
              : data.mode === "no_new_content"
                ? "Nenhum trecho novo encontrado. O resumo atual foi preservado."
                : finishNotice(data.reason),
          );
        }
        await refreshBundle();
      } catch (err) {
        if (err instanceof ApiRequestError && err.status === 429) {
          clearRetryTimer();
          rateLimitedRef.current = true;
          setStatus("partial");
          setNotice(RATE_LIMIT_MESSAGE);
          const delayMs = (err.details as { retryAfterMs?: number })?.retryAfterMs ?? 15_000;
          setNotice(`Cota esgotada. Retentando automaticamente em ${Math.ceil(delayMs / 1000)}s…`);
          retryTimerRef.current = setTimeout(() => {
            rateLimitedRef.current = false;
            setError("");
            setNotice("");
            void activate();
          }, delayMs);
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

  async function activate(restart = false) {
    if (startingRef.current || activeRef.current) return;
    startingRef.current = true;
    try {
      setShowConsent(false);
      setShowRestart(false);
      setError("");
      setNotice("");
      const summaryContinuation =
        !restart && hasMaterialContent(material) && !materialCoversLesson(material, lessonDurationSec);
      const resumePoint = analyzedUntilSec ?? materialAnalyzedUntil(material);
      const plan = planCapture(captureEnvironment());
      if (!plan.ok) {
        setSupportIssue(plan.message);
        setError(plan.message);
        setStatus("error");
        return;
      }
      const video = videoRef.current;
      if (!video) {
        setError("O player ainda não está pronto. Aguarde o vídeo carregar e tente novamente.");
        return;
      }

      setStarting(true);
      setStatus("starting");
      // No Safari/iOS não existe captureStream(); acquireAudioCapture cai para
      // Web Audio e devolve um MediaStream gravável.
      const capture = await acquireAudioCapture(video, { preferElement: plan.preferElement });
      if (capture.stream.getAudioTracks().length === 0) {
        capture.release();
        throw new Error("Este vídeo não expôs uma faixa de áudio. O assistente não pode ser ativado.");
      }
      captureRef.current = capture;
      streamRef.current = capture.stream;

      const mime = typeof MediaRecorder.isTypeSupported === "function"
        ? pickAudioMimeType((type) => MediaRecorder.isTypeSupported(type))
        : pickAudioMimeType();
      if (!mime) throw new Error("Seu navegador não suporta um formato de áudio compatível com a transcrição.");
      mimeRef.current = mime;
      apiMimeRef.current = normalizeApiMimeType(mime);

      const data = await apiFetch<StartResponse>("/api/ai/transcript/start", {
        method: "POST",
        body: JSON.stringify({ lessonId, language: navigator.language || "pt-BR", restart }),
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

      // "Continuar resumo": volta o player para o último ponto efetivamente
      // analisado, não para o tempo atual do vídeo. Só assim o trecho que ficou
      // de fora é capturado e o resumo é realmente complementado.
      if (summaryContinuation && resumePoint > 0.5 && Number.isFinite(resumePoint)) {
        const max = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : resumePoint;
        const target = Math.max(0, Math.min(max, resumePoint));
        video.currentTime = target;
        setNotice(
          `Retomando a análise de ${formatTime(target)}. O resumo anterior será preservado e complementado.`,
        );
      }

      if (restart) {
        setSegments([]);
        setMaterial(null);
        setStale(false);
        setAnalyzedUntilSec(null);
        setPending(0);
        if (Number.isFinite(video.duration) && video.duration > 0) video.currentTime = 0;
        setNotice("Transcrição e apostila anteriores apagadas. Dê play para gravar a aula desde o início.");
      }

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

  /** Salta para o momento real da aula respeitando o estado do player. */
  function jumpTo(seconds: number) {
    const video = videoRef.current;
    if (!video || !Number.isFinite(seconds)) {
      setNotice("O player ainda não está disponível. Aguarde o vídeo carregar.");
      return;
    }
    const wasPlaying = !video.paused && !video.ended;
    const max = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : seconds;
    video.currentTime = Math.max(0, Math.min(max, seconds));
    if (wasPlaying) void video.play().catch(() => {});
  }

  async function updateMaterial() {
    if (updating) return;
    setUpdating(true);
    setError("");
    setNotice("");
    try {
      const data = await apiFetch<MaterialResponse>("/api/ai/material", {
        method: "POST",
        body: JSON.stringify({ lessonId }),
      });
      if (data.material) setMaterial(data.material);
      setStale(Boolean(data.stale));
      if (data.status === "completed") {
        setStatus("completed");
        setNotice("Material atualizado com a transcrição atual.");
      }
    } catch (err) {
      setError(updateMaterialErrorMessage(err));
    } finally {
      setUpdating(false);
    }
  }

  useEffect(() => {
    startChunkRef.current = startChunk;
    stopRecorderRef.current = stopRecorder;
    finishRef.current = finishSession;
  });

  useEffect(() => {
    const plan = planCapture(captureEnvironment());
    setSupportIssue(plan.ok ? null : plan.message);
  }, []);

  // Carrega transcrição/material já existentes (sem chamar IA).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await apiFetch<BundleResponse>(`/api/ai/transcript?lessonId=${encodeURIComponent(lessonId)}`);
        if (cancelled) return;
        if (Array.isArray(data.segments)) setSegments(data.segments);
        if (hasMaterialContent(data.material)) setMaterial(data.material);
        setStale(Boolean(data.stale));
        setLessonDurationSec(typeof data.lessonDurationSec === "number" ? data.lessonDurationSec : null);
        setAnalyzedUntilSec(typeof data.analyzedUntilSec === "number" ? data.analyzedUntilSec : null);
        setPendingNewSegments(Number(data.pendingSegmentCount) || 0);
        if (data.status === "completed") {
          setStatus("completed");
        } else if (hasMaterialContent(data.material)) {
          setStatus("partial");
        } else if (data.status !== "idle" && Array.isArray(data.segments) && data.segments.length > 0) {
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
      // iOS suspende o AudioContext ao trocar de app/aba; retomar aqui mantém
      // a captura (e o som) vivos depois que o aluno volta para a aula.
      void captureRef.current?.resume();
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
      clearRetryTimer();
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("ended", onEnded);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onPageHide);
    };
  }, [active, videoRef]);

  useEffect(() => {
    return () => {
      clearRetryTimer();
      if (activeRef.current) {
        unloadRef.current = true;
        stopRecorderRef.current("abandon", false);
      } else {
        cleanupStream();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasSummary = hasMaterialContent(material);
  const summaryComplete = hasSummary && materialCoversLesson(material, lessonDurationSec);
  const continuing = status === "partial" && !hasSummary;
  const canContinueSummary = !active && !starting && hasSummary && !summaryComplete;
  const canActivateFresh =
    !active && !starting && !hasSummary && (status === "idle" || status === "error" || status === "partial");
  const canActivate = canContinueSummary || canActivateFresh;
  const resumeAt = analyzedUntilSec ?? materialAnalyzedUntil(material);
  const incompleteSummary = hasSummary && !summaryComplete;
  const statusTone = stale || (!active && incompleteSummary)
    ? "amber"
    : status === "completed"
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
              Transforma a videoaula em uma apostila: resumo, conceitos, fórmulas, mapa mental, revisão e flashcards — com links para o vídeo.
            </p>
          </div>
        </div>
        <StatusBadge
          status={status}
          active={active}
          pending={pending}
          tone={statusTone}
          stale={stale && hasSummary}
          complementing={hasSummary}
          incompleteSummary={incompleteSummary}
        />
      </div>

      <div className="space-y-4 p-4">
        <LessonQuestionStatus lessonId={lessonId} />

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
              <Sparkles className="h-4 w-4" />{" "}
              {canContinueSummary ? "Continuar resumo" : continuing ? "Continuar transcrição" : "Ativar Assistente"}
            </Button>
            <p className="text-xs text-ink-muted">
              {canContinueSummary
                ? resumeAt > 0
                  ? `A análise parou em ${formatTime(resumeAt)}. O assistente retoma desse ponto e analisa só o conteúdo novo.`
                  : "Já existe um resumo parcial. O assistente complementa o conteúdo sem apagar o que já foi salvo."
                : "O áudio só é enviado enquanto a aula estiver tocando."}
            </p>
          </div>
        )}

        {canActivate && showConsent && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-100">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <AlertCircle className="h-4 w-4" /> Antes de {canContinueSummary ? "continuar o resumo" : "ativar"}
            </p>
            {canContinueSummary && (
              <p className="mt-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs leading-relaxed text-amber-100">
                Esta aula já tem um resumo parcial
                {resumeAt > 0 ? ` (analisado até ${formatTime(resumeAt)})` : ""}. Ao continuar, o player volta para
                esse ponto, o assistente analisa somente o conteúdo novo e complementa o resumo. Nada do que já existe
                é apagado.
                {pendingNewSegments > 0
                  ? ` Há ${pendingNewSegments} trecho${pendingNewSegments > 1 ? "s" : ""} transcrito${pendingNewSegments > 1 ? "s" : ""} ainda não analisado${pendingNewSegments > 1 ? "s" : ""}.`
                  : ""}
              </p>
            )}
            {continuing && (
              <p className="mt-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs leading-relaxed text-amber-100">
                Esta aula já tem uma transcrição parcial
                {segments.length > 0 ? ` (${segments.length} trecho${segments.length > 1 ? "s" : ""})` : ""}. Ao
                continuar, os novos trechos serão adicionados sem apagar os já salvos.
              </p>
            )}
            <p className="mt-2 text-xs leading-relaxed text-amber-100/85">
              O áudio desta aula será enviado a serviços externos no modo gratuito: Groq para transcrever e Google
              Gemini para analisar o conteúdo em duas etapas (análise dos assuntos + produção da apostila). Use apenas
              com conteúdo de estudo que não seja confidencial. Você pode encerrar a qualquer momento; o que já foi
              transcrito continua salvo.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void activate()} loading={starting}>
                {canContinueSummary ? "Continuar resumo" : continuing ? "Continuar" : "Ativar"}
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
                ? hasSummary
                  ? "Complementando o resumo existente…"
                  : "Analisando a aula e gerando a apostila…"
                : pending > 0
                  ? `Processando ${pending} trecho${pending > 1 ? "s" : ""}…`
                  : status === "recording"
                    ? "Gravando o áudio da aula"
                    : status === "paused"
                      ? "Pausado junto com o vídeo"
                      : "Transcrição ativa"}
            </Badge>
            <Button size="sm" variant="ghost" onClick={stopAndFinish} disabled={status === "finishing"}>
              {hasSummary ? "Encerrar e complementar resumo" : "Encerrar e gerar material"}
            </Button>
          </div>
        )}

        {active && (
          <p className="text-[11px] leading-relaxed text-ink-faint">
            Pausar o vídeo pausa o envio. Ao pular um trecho, o pedaço em andamento é descartado para não gravar
            áudio com horário errado. Ao terminar o vídeo,{" "}
            {hasSummary
              ? "o resumo existente é complementado com o conteúdo novo, sem apagar o anterior."
              : "a apostila é gerada automaticamente."}
          </p>
        )}

        {!active && status === "partial" && !hasSummary && !showConsent && (
          <p className="text-xs leading-relaxed text-ink-muted">
            A transcrição desta aula ficou parcial. O conteúdo já salvo aparece abaixo; use “Continuar
            transcrição” para complementá-lo a partir do próximo trecho, sem apagar o que já existe.
          </p>
        )}

        {!active && hasSummary && !summaryComplete && !showConsent && (
          <p className="text-xs leading-relaxed text-ink-muted">
            O resumo desta aula está parcial
            {resumeAt > 0
              ? ` (analisado até ${formatTime(resumeAt)}${lessonDurationSec ? ` de ${formatTime(lessonDurationSec)}` : ""})`
              : ""}
            . Use “Continuar resumo” para retomar exatamente desse ponto e complementar o conteúdo sem apagar o que
            já foi salvo.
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

        {hasMaterialContent(material) && (
          <div className="border-t border-surface-border pt-4">
            <div className="mb-3">
              <h3 className="font-display text-sm font-bold text-ink">Apostila da aula</h3>
              <p className="mt-0.5 text-[11px] text-ink-muted">
                {formatMaterialDate(material)}
                {material.model ? ` · ${material.model}` : ""}
              </p>
            </div>
            <MaterialPanel
              material={material}
              lessonTitle={lessonTitle}
              stale={stale}
              updating={updating}
              onUpdate={() => void updateMaterial()}
              onSeek={jumpTo}
            />
          </div>
        )}

        {status === "completed" && !hasMaterialContent(material) && (
          <p className="text-xs text-ink-muted">
            O material desta aula já foi gerado, mas não foi retornado pelo servidor. Recarregue a página.
          </p>
        )}

        {!active && !starting && (hasSummary || status === "completed") && (
          <div className="border-t border-surface-border pt-4">
            {!showRestart ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-ink-muted">Precisa refazer a transcrição e a apostila desta aula?</p>
                <Button size="sm" variant="ghost" onClick={() => setShowRestart(true)} disabled={Boolean(supportIssue)}>
                  <RefreshCw className="h-4 w-4" /> Regerar análise
                </Button>
              </div>
            ) : (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-red-100">
                <p className="flex items-center gap-2 text-sm font-semibold">
                  <AlertCircle className="h-4 w-4" /> Regerar análise do zero
                </p>
                <p className="mt-1 text-xs leading-relaxed text-red-100/85">
                  Isso apaga a transcrição e a apostila atuais desta aula e grava o áudio novamente. Progresso,
                  anotações e questões já geradas são mantidos.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void activate(true)} loading={starting}>
                    Apagar e regravar
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setShowRestart(false)}>
                    Cancelar
                  </Button>
                </div>
              </div>
            )}
          </div>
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
  stale,
  complementing,
  incompleteSummary,
}: {
  status: CaptureStatus;
  active: boolean;
  pending: number;
  tone: "brand" | "aqua" | "green" | "amber" | "red" | "neutral";
  stale: boolean;
  complementing?: boolean;
  incompleteSummary?: boolean;
}) {
  if (!active && status === "idle") {
    return <Badge tone="neutral">Opcional</Badge>;
  }
  if (stale) {
    return <Badge tone="amber">Desatualizado</Badge>;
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
            ? complementing
              ? "Complementando resumo…"
              : "Gerando apostila…"
            : status === "completed"
              ? incompleteSummary
                ? "Parcial"
                : "Apostila pronta"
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
