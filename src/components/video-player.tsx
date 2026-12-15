"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check, CheckCircle2, ChevronLeft, ChevronRight, FastForward, Gauge, ListVideo,
  Loader2, Maximize, Minimize, Pause, PictureInPicture2, Play, Rewind, Settings2,
  SkipForward, Volume1, Volume2, VolumeX,
} from "lucide-react";
import { ApiRequestError, apiFetch, formatTime } from "@/lib/client/api";
import { Badge, Button } from "./ui";
import { LessonNotes } from "./lesson-notes";
import { AiStudyAssistant } from "./ai-study-assistant";
import { cn } from "@/lib/cn";
import { clampBoostGain, DEFAULT_BOOST_GAIN, MAX_BOOST_GAIN, setAudioEnhancement } from "@/lib/audio-capture";

type ProgressInfo = { positionSec: number; percent: number; completed: boolean } | null;

export type PlayerLesson = {
  id: string;
  title: string;
  description: string;
  durationSec: number | null;
  module: { id: string; name: string; subject: { name: string; accent: string } };
  progress: ProgressInfo;
  siblings: { id: string; title: string; position: number; durationSec: number | null }[];
  nextLessonId: string | null;
  prevLessonId: string | null;
};

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

type ProgressResponse = {
  progress: { positionSec: number; percent: number; completed: boolean };
};

type ProgressSaveJob = {
  lessonId: string;
  positionSec: number;
  markCompleted: boolean;
  explicit: boolean;
  refresh: boolean;
  attempts: number;
  resolve?: (ok: boolean) => void;
};

type SaveOptions = {
  force?: boolean;
  markCompleted?: boolean;
  explicit?: boolean;
  refresh?: boolean;
};

type SaveFailure = { job: ProgressSaveJob; message: string };

function saveErrorMessage(error: unknown): string {
  const status = error instanceof ApiRequestError ? error.status : 0;
  if (status === 401) return "Sessão expirada. Faça login novamente para salvar o progresso.";
  if (status === 403) return "CSRF inválido ou sessão expirada. Recarregue a página e tente novamente.";
  if (status === 404) return "Aula não encontrada. Recarregue a página.";
  if (status === 429) return "Muitas tentativas de salvar. Aguarde alguns segundos e tente novamente.";
  if (status >= 500) return "Falha ao salvar progresso no servidor. Tente novamente.";
  if (status >= 400) return "O servidor recusou o progresso enviado. Recarregue a página e tente novamente.";
  return "Falha ao salvar progresso. Verifique sua conexão e tente novamente.";
}

// 401/403/404/400 não melhoram com retry imediato: só faz sentido insistir em
// falhas transitórias (rede, 408, 429, 5xx).
function isRetryableSaveError(error: unknown): boolean {
  if (!(error instanceof ApiRequestError)) return true;
  if (error.status === 408 || error.status === 429) return true;
  return error.status >= 500 || error.status === 0;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function progressBody(
  lessonId: string,
  durationSec: number,
  job: Pick<ProgressSaveJob, "positionSec" | "markCompleted">,
): string {
  const duration = Number.isFinite(durationSec) ? Math.round(durationSec) : 0;
  return JSON.stringify({
    lessonId,
    positionSec: Math.max(0, Math.floor(job.positionSec)),
    ...(duration > 0 ? { durationSec: duration } : {}),
    ...(job.markCompleted ? { completed: true } : {}),
  });
}

type WebkitVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
};

type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type WebkitElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function VideoPlayer({
  lesson,
  aiAssistantEnabled = false,
  startAtSec = null,
}: {
  lesson: PlayerLesson;
  aiAssistantEnabled?: boolean;
  startAtSec?: number | null;
}) {
  const router = useRouter();
  const startAt = Number.isFinite(startAtSec) && (startAtSec ?? 0) > 0 ? Math.floor(startAtSec!) : null;
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const positionRef = useRef(lesson.progress?.positionSec ?? 0);
  const durationRef = useRef(lesson.durationSec ?? 0);
  const readyRef = useRef(false);
  const lessonIdRef = useRef(lesson.id);
  lessonIdRef.current = lesson.id;
  const completedRef = useRef(Boolean(lesson.progress?.completed));
  const completingRef = useRef(false);
  const navigatingRef = useRef(false);
  const saveRef = useRef<{
    lastSaved: number;
    queue: ProgressSaveJob[];
    draining: boolean;
    lastBeaconAt: number;
  }>({
    lastSaved: lesson.progress?.positionSec ?? 0,
    queue: [],
    draining: false,
    lastBeaconAt: 0,
  });

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(lesson.durationSec ?? 0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [boost, setBoost] = useState(1); // 1.0 = normal, >1 = reforço (Web Audio)
  const [boostError, setBoostError] = useState("");
  const [rate, setRate] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [pictureInPicture, setPictureInPicture] = useState(false);
  const [pipSupported, setPipSupported] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [menu, setMenu] = useState<"speed" | "quality" | null>(null);
  const [completed, setCompleted] = useState(Boolean(lesson.progress?.completed));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<SaveFailure | null>(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [resumeHint, setResumeHint] = useState<number | null>(null);

  // Fila serializada: um save por vez, sempre com a posição mais recente.
  // Saves automáticos são coalescidos; ações explícitas nunca são descartadas.
  const drainQueue = useCallback(async () => {
    const ref = saveRef.current;
    if (ref.draining) return;
    ref.draining = true;
    setSaving(true);
    try {
      while (ref.queue.length > 0) {
        const job = ref.queue.shift();
        if (!job) break;
        try {
          const data = await apiFetch<ProgressResponse>("/api/progress", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: progressBody(job.lessonId, durationRef.current, job),
          });
          // A fila pode terminar depois de trocar de aula: só reflete no estado
          // se o job ainda pertence à aula exibida.
          if (job.lessonId !== lessonIdRef.current) {
            job.resolve?.(true);
            continue;
          }
          ref.lastSaved = data.progress.positionSec;
          // Um save automático não deve apagar o aviso de uma ação explícita
          // (ex.: concluir) que ainda falhou; só o mesmo tipo de ação limpa.
          setSaveError((current) => {
            if (!current) return null;
            if (!current.job.explicit) return null;
            return job.markCompleted === current.job.markCompleted ? null : current;
          });
          const wasCompleted = completedRef.current;
          if (data.progress.completed !== wasCompleted) {
            completedRef.current = data.progress.completed;
            setCompleted(data.progress.completed);
          }
          if (data.progress.completed) completingRef.current = false;
          // Ao concluir/desconcluir, reflete o novo estado na sidebar e no módulo.
          if (job.refresh || data.progress.completed !== wasCompleted) router.refresh();
          job.resolve?.(true);
        } catch (error) {
          if (job.attempts < 2 && isRetryableSaveError(error)) {
            job.attempts += 1;
            ref.queue.unshift(job);
            await wait(500 * job.attempts);
            continue;
          }
          if (job.lessonId === lessonIdRef.current) {
            setSaveError((current) => (
              current?.job.explicit && !job.explicit
                ? current
                : { job, message: saveErrorMessage(error) }
            ));
          }
          if (job.markCompleted && job.lessonId === lessonIdRef.current) completingRef.current = false;
          job.resolve?.(false);
        }
      }
    } finally {
      ref.draining = false;
      setSaving(false);
    }
  }, [lesson.id, router]);

  const saveProgress = useCallback((position: number, options: SaveOptions = {}): Promise<boolean> => {
    const { force = false, markCompleted = false, explicit = false, refresh = false } = options;
    if (!Number.isFinite(position) || position < 0) return Promise.resolve(false);
    const ref = saveRef.current;
    const wanted = Math.max(0, Math.floor(position));
    const isManual = explicit || markCompleted;
    // Save automático antes do vídeo carregar (ou antes do resume aplicado) não
    // pode gravar 0 por cima da posição persistida.
    if (!force && !isManual) {
      if (!readyRef.current) return Promise.resolve(false);
      if (Math.abs(wanted - ref.lastSaved) < 5) return Promise.resolve(false);
    }
    if (markCompleted && completedRef.current && !refresh) return Promise.resolve(true);
    // Evita enfileirar um pedido de conclusão por timeupdate enquanto o anterior
    // (ou o retry dele) ainda está em andamento.
    if (markCompleted && completingRef.current) return Promise.resolve(true);
    if (markCompleted) completingRef.current = true;

    return new Promise<boolean>((resolve) => {
      const job: ProgressSaveJob = {
        lessonId: lesson.id,
        positionSec: wanted,
        markCompleted,
        explicit: isManual,
        refresh: refresh || markCompleted,
        attempts: 0,
        resolve,
      };
      if (!job.explicit) {
        // Coalesce saves automáticos: o mais novo substitui o pendente.
        const index = ref.queue.findIndex((queued) => !queued.explicit);
        if (index >= 0) {
          ref.queue[index].resolve?.(false);
          ref.queue[index] = job;
        } else {
          ref.queue.push(job);
        }
      } else {
        ref.queue.push(job);
      }
      void drainQueue();
    });
  }, [drainQueue]);

  // Flush best-effort para quando a aba é escondida/fechada: keepalive garante
  // que o request sobreviva à navegação, com CSRF/credentials do apiFetch.
  const sendProgressBeacon = useCallback((position: number, markCompleted: boolean) => {
    void apiFetch<ProgressResponse>("/api/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: progressBody(lesson.id, durationRef.current, { positionSec: position, markCompleted }),
    }).catch(() => {});
  }, [lesson.id]);

  const flushBeacon = useCallback(() => {
    const ref = saveRef.current;
    const now = Date.now();
    if (now - ref.lastBeaconAt < 1500) return;
    const position = positionRef.current;
    const pendingCompletion = ref.queue.some((job) => job.markCompleted);
    const markCompleted = completedRef.current || pendingCompletion;
    if (!readyRef.current && !markCompleted) return;
    if (position < 1 && !markCompleted) return;
    ref.lastBeaconAt = now;
    if (position > ref.lastSaved) ref.lastSaved = position;
    sendProgressBeacon(position, markCompleted);
  }, [sendProgressBeacon]);

  // Sem throttle: usado no unmount/troca de aula, quando perdemos a chance.
  const sendFinalBeacon = useCallback(() => {
    const position = positionRef.current;
    const markCompleted = completedRef.current
      || saveRef.current.queue.some((job) => job.markCompleted);
    if (!readyRef.current && !markCompleted) return;
    if (position < 1 && !markCompleted) return;
    sendProgressBeacon(position, markCompleted);
  }, [sendProgressBeacon]);

  const retrySave = useCallback(() => {
    const failure = saveError;
    if (!failure) return;
    const ref = saveRef.current;
    setSaveError(null);
    ref.queue.unshift({ ...failure.job, attempts: 0, explicit: true, resolve: undefined });
    void drainQueue();
  }, [drainQueue, saveError]);

  const goToLesson = useCallback(async (targetId: string) => {
    if (navigatingRef.current) return;
    navigatingRef.current = true;
    const video = videoRef.current;
    const position = positionRef.current || video?.currentTime || 0;
    try {
      // Navegar só depois de tentar persistir a posição atual.
      await saveProgress(position, { force: true, explicit: true });
    } finally {
      router.push(`/assistir/${targetId}`);
      // Libera após a transição (evita navegações duplicadas por clique repetido).
      setTimeout(() => { navigatingRef.current = false; }, 1500);
    }
  }, [router, saveProgress]);

  // Ao trocar de aula o componente é reaproveitado: reinicia o estado de save.
  // Depende apenas do id para que router.refresh() (novo progresso) não
  // reinicie a reprodução.
  useEffect(() => {
    const ref = saveRef.current;
    const resume = lesson.progress?.positionSec ?? 0;
    ref.lastSaved = resume;
    ref.queue = [];
    ref.lastBeaconAt = 0;
    completedRef.current = Boolean(lesson.progress?.completed);
    completingRef.current = false;
    readyRef.current = false;
    durationRef.current = lesson.durationSec ?? 0;
    positionRef.current = startAt ?? resume;
    setCompleted(Boolean(lesson.progress?.completed));
    setSaving(false);
    setSaveError(null);
    setCurrentTime(startAt ?? resume);
    setDuration(lesson.durationSec ?? 0);
    setBuffered(0);
    setPlaying(false);
    setResumeHint(startAt === null && resume > 5 ? resume : null);
    setLoading(true);
    setMessage("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson.id, startAt]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => setMessage("Não foi possível iniciar a reprodução."));
    else video.pause();
  }, []);

  const seek = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;
    video.currentTime = Math.max(0, Math.min(video.duration - 0.1, video.currentTime + seconds));
    positionRef.current = video.currentTime;
  }, []);

  const applyBoost = useCallback(async (nextGain: number) => {
    const video = videoRef.current;
    if (!video) return;
    const gain = clampBoostGain(nextGain);
    setBoost(gain);
    setBoostError("");
    if (gain <= 1.01) {
      await setAudioEnhancement(video, { enabled: false }).catch(() => undefined);
      return;
    }
    const result = await setAudioEnhancement(video, { enabled: true, gain }).catch(() => null);
    if (!result) {
      setBoost(1);
      setBoostError("Reforço de áudio não suportado neste navegador/dispositivo.");
      window.setTimeout(() => setBoostError(""), 4000);
    }
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const container = containerRef.current as WebkitElement | null;
    const video = videoRef.current as WebkitVideo | null;
    if (!container || !video) return;
    const doc = document as WebkitDocument;

    if (video.webkitDisplayingFullscreen) {
      video.webkitExitFullscreen?.();
      return;
    }
    if (document.fullscreenElement || doc.webkitFullscreenElement) {
      await (document.exitFullscreen?.() ?? doc.webkitExitFullscreen?.());
      return;
    }
    // No iPhone/iPad a Fullscreen API não funciona em elementos: só o vídeo entra em tela cheia.
    if (isIOS() && typeof video.webkitEnterFullscreen === "function") {
      try {
        void video.play().catch(() => {});
        video.webkitEnterFullscreen();
        return;
      } catch {
        // Alguns navegadores exigem o vídeo carregado; tenta a API padrão abaixo.
      }
    }
    try {
      if (typeof container.requestFullscreen === "function") await container.requestFullscreen();
      else if (typeof container.webkitRequestFullscreen === "function") await container.webkitRequestFullscreen();
      else setMessage("Tela cheia indisponível neste navegador.");
    } catch {
      setMessage("Tela cheia indisponível neste navegador.");
    }
  }, []);

  const togglePictureInPicture = useCallback(async () => {
    const video = videoRef.current as WebkitVideo | null;
    if (!video) return;
    if (
      typeof video.webkitSetPresentationMode === "function"
      && video.webkitSupportsPresentationMode?.("picture-in-picture")
    ) {
      try {
        const inPip = video.webkitPresentationMode === "picture-in-picture";
        video.webkitSetPresentationMode(inPip ? "inline" : "picture-in-picture");
        setPictureInPicture(!inPip);
        return;
      } catch {
        // Mantém o fallback para a API padrão.
      }
    }
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
      return;
    }
    if (!document.pictureInPictureEnabled) {
      setMessage("Picture-in-Picture não está disponível neste navegador.");
      return;
    }
    try {
      await video.requestPictureInPicture();
    } catch {
      setMessage("Não foi possível ativar o Picture-in-Picture. Aguarde o vídeo carregar e tente novamente.");
    }
  }, []);

  useEffect(() => {
    const video = videoRef.current as WebkitVideo | null;
    setPipSupported(Boolean(
      document.pictureInPictureEnabled
      || video?.webkitSupportsPresentationMode?.("picture-in-picture"),
    ));
  }, []);

  useEffect(() => {
    const doc = document as WebkitDocument;
    const video = videoRef.current as WebkitVideo | null;
    const update = () => {
      setFullscreen(Boolean(
        document.fullscreenElement
        || doc.webkitFullscreenElement
        || video?.webkitDisplayingFullscreen,
      ));
    };
    document.addEventListener("fullscreenchange", update);
    document.addEventListener("webkitfullscreenchange", update);
    video?.addEventListener("webkitbeginfullscreen", update);
    video?.addEventListener("webkitendfullscreen", update);
    update();
    return () => {
      document.removeEventListener("fullscreenchange", update);
      document.removeEventListener("webkitfullscreenchange", update);
      video?.removeEventListener("webkitbeginfullscreen", update);
      video?.removeEventListener("webkitendfullscreen", update);
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const resume = lesson.progress?.positionSec ?? 0;
    let loadedOnce = false;

    const onLoaded = () => {
      if (loadedOnce) return;
      loadedOnce = true;
      const videoDuration = Number.isFinite(video.duration) ? video.duration : 0;
      durationRef.current = videoDuration || lesson.durationSec || 0;
      setDuration(durationRef.current);
      if (startAt !== null && startAt < (videoDuration || Infinity) - 2) {
        video.currentTime = startAt;
        positionRef.current = startAt;
        setCurrentTime(startAt);
        setResumeHint(null);
      } else if (resume > 5 && resume < (videoDuration || Infinity) - 10) {
        video.currentTime = resume;
        positionRef.current = resume;
        setCurrentTime(resume);
      } else {
        positionRef.current = video.currentTime;
      }
      // Só a partir daqui saves automáticos são seguros (resume já aplicado).
      readyRef.current = true;
      setLoading(false);
    };
    const onTime = () => {
      positionRef.current = video.currentTime;
      setCurrentTime(video.currentTime);
      if (video.buffered.length) setBuffered(video.buffered.end(video.buffered.length - 1));
      if (!readyRef.current) return;
      void saveProgress(video.currentTime);
      if (!completedRef.current && video.duration && video.currentTime / video.duration >= 0.95) {
        void saveProgress(video.currentTime, { force: true, markCompleted: true, refresh: true });
      }
    };
    const onEnded = () => {
      setPlaying(false);
      const endPosition = Number.isFinite(video.duration) ? video.duration : video.currentTime;
      void saveProgress(endPosition, { force: true, markCompleted: true, explicit: true, refresh: true });
    };
    const onPause = () => {
      setPlaying(false);
      // Flush ao pausar: ação do usuário, não pode esperar o próximo tick.
      if (readyRef.current) void saveProgress(video.currentTime, { force: true });
    };
    const onError = () => {
      setLoading(false);
      setMessage("Não foi possível carregar o vídeo. Verifique a conexão e tente novamente.");
      // O player só sabe que o byte stream falhou; buscamos a mensagem real da API
      // (ex.: Drive desconectado) para orientar o usuário em vez de um erro genérico.
      void fetch(`/api/stream/${lesson.id}`, { headers: { Range: "bytes=0-0" }, cache: "no-store" })
        .then(async (response) => {
          if (response.ok) return;
          const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
          if (typeof payload?.error === "string" && payload.error.trim()) setMessage(payload.error);
        })
        .catch(() => undefined);
    };
    const onEnterPip = () => setPictureInPicture(true);
    const onLeavePip = () => setPictureInPicture(false);
    const onWebkitPip = () => {
      setPictureInPicture((video as WebkitVideo).webkitPresentationMode === "picture-in-picture");
    };
    const onPlay = () => setPlaying(true);
    const onWaiting = () => setLoading(true);
    const onPlaying = () => setLoading(false);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushBeacon();
    };
    const onPageHide = () => flushBeacon();

    video.addEventListener("loadedmetadata", onLoaded);
    video.addEventListener("timeupdate", onTime);
    video.addEventListener("ended", onEnded);
    video.addEventListener("pause", onPause);
    video.addEventListener("error", onError);
    video.addEventListener("enterpictureinpicture", onEnterPip);
    video.addEventListener("leavepictureinpicture", onLeavePip);
    video.addEventListener("webkitpresentationmodechanged", onWebkitPip);
    video.addEventListener("play", onPlay);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("playing", onPlaying);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onPageHide);
    // Metadados podem ter carregado antes da hidratação (vídeo em cache):
    // sem isso o player ficaria no spinner e o resume não seria aplicado.
    if (video.readyState >= 1 && video.currentSrc.includes(`/api/stream/${lesson.id}`)) onLoaded();
    return () => {
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("error", onError);
      video.removeEventListener("enterpictureinpicture", onEnterPip);
      video.removeEventListener("leavepictureinpicture", onLeavePip);
      video.removeEventListener("webkitpresentationmodechanged", onWebkitPip);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onPlaying);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onPageHide);
      // Ao sair/trocar de aula, garante a posição via keepalive (sobrevive à navegação).
      sendFinalBeacon();
    };
    // Reinicia listeners só por aula: router.refresh() não deve rebobinar o vídeo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson.id, saveProgress, flushBeacon, sendFinalBeacon]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.key === " " || event.key.toLowerCase() === "k") { event.preventDefault(); togglePlay(); }
      else if (event.key === "ArrowLeft") { event.preventDefault(); seek(-5); }
      else if (event.key === "ArrowRight") { event.preventDefault(); seek(5); }
      else if (event.key.toLowerCase() === "j") seek(-10);
      else if (event.key.toLowerCase() === "l") seek(10);
      else if (event.key.toLowerCase() === "f") void toggleFullscreen();
      else if (event.key.toLowerCase() === "m") { setMuted((v) => !v); }
      else if (/^[0-9]$/.test(event.key) && videoRef.current?.duration) {
        videoRef.current.currentTime = (Number(event.key) / 10) * videoRef.current.duration;
        positionRef.current = videoRef.current.currentTime;
      }
      setControlsVisible(true);
      restartHideTimer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [seek, togglePlay, toggleFullscreen]);

  function restartHideTimer() {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) setControlsVisible(false);
    }, 2800);
  }

  function dismissResume() {
    const video = videoRef.current;
    if (video && resumeHint !== null) video.currentTime = 0;
    positionRef.current = 0;
    setResumeHint(null);
  }

  const percent = duration ? Math.min(100, (currentTime / duration) * 100) : 0;
  const volumeIcon = muted || volume === 0 ? <VolumeX className="h-5 w-5" /> : volume < 0.5 ? <Volume1 className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />;

  const seekFromPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const video = videoRef.current;
    if (!video?.duration || rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    video.currentTime = ratio * video.duration;
    positionRef.current = video.currentTime;
    setCurrentTime(video.currentTime);
  };

  return (
    <div className="space-y-4">
      <div
        ref={containerRef}
        className="video-frame group relative aspect-video w-full overflow-hidden rounded-2xl border border-surface-border bg-black shadow-[0_30px_80px_-40px_rgba(0,0,0,1)]"
        onMouseMove={() => { setControlsVisible(true); restartHideTimer(); }}
        onMouseLeave={() => { if (playing) setControlsVisible(false); }}
        onTouchStart={() => { setControlsVisible(true); restartHideTimer(); }}
      >
        <video
          ref={videoRef}
          src={`/api/stream/${lesson.id}`}
          className="h-full w-full bg-black object-contain"
          playsInline
          preload="metadata"
          onClick={togglePlay}
          onDoubleClick={() => void toggleFullscreen()}
        />

        {loading && !message && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center bg-black/20">
            <Loader2 className="h-10 w-10 animate-spin text-brand-300" />
          </div>
        )}

        {!playing && !loading && (
          <button onClick={togglePlay} className="absolute inset-0 grid place-items-center bg-black/25 transition hover:bg-black/10" aria-label="Reproduzir">
            <span className="grid h-20 w-20 place-items-center rounded-full border border-white/20 bg-black/55 backdrop-blur transition hover:scale-110 hover:border-brand-300">
              <Play className="ml-1 h-8 w-8 fill-white text-white" />
            </span>
          </button>
        )}

        {resumeHint !== null && (
          <div className="absolute bottom-24 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-white/15 bg-black/85 px-4 py-2.5 text-xs text-white backdrop-blur">
            <span>Retomar de {formatTime(resumeHint)}?</span>
            <button onClick={() => setResumeHint(null)} className="font-bold text-brand-300 hover:text-brand-200">Sim</button>
            <button onClick={dismissResume} className="text-white/60 hover:text-white">Do início</button>
          </div>
        )}

        {message && (
          <div className="absolute inset-x-4 top-4 z-20 mx-auto max-w-md rounded-xl border border-red-500/40 bg-red-950/85 px-4 py-3 text-center text-sm text-red-100 backdrop-blur">
            {message}
            <button onClick={() => { setMessage(""); videoRef.current?.load(); }} className="ml-3 font-bold underline">Tentar novamente</button>
          </div>
        )}

        {saveError && (
          <div role="alert" className="absolute inset-x-4 top-16 z-20 mx-auto flex max-w-md flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-xl border border-amber-500/40 bg-amber-950/90 px-4 py-2.5 text-center text-xs text-amber-100 backdrop-blur">
            <span>{saveError.message}</span>
            <button onClick={retrySave} className="font-bold underline hover:text-amber-50">Tentar novamente</button>
            <button onClick={() => setSaveError(null)} className="text-amber-100/60 hover:text-amber-100" aria-label="Fechar aviso de progresso">✕</button>
          </div>
        )}

        {/* Controles */}
        <div className={cn("absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black via-black/70 to-transparent px-3 pb-3 pt-12 transition-opacity duration-300 sm:px-5 sm:pb-4", controlsVisible || !playing ? "opacity-100" : "pointer-events-none opacity-0")}>
          <div
            className="group/bar relative mb-3 h-5 cursor-pointer touch-none"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              seekFromPointer(event);
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) seekFromPointer(event);
            }}
            onPointerUp={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            role="slider"
            aria-label="Progresso do vídeo"
            aria-valuenow={Math.round(percent)}
            tabIndex={0}
          >
            <div className="absolute inset-x-0 top-1.5 h-1 rounded-full bg-white/25" />
            {duration > 0 && <div className="absolute left-0 top-1.5 h-1 rounded-full bg-white/35" style={{ width: `${Math.min(100, (buffered / duration) * 100)}%` }} />}
            <div className="absolute left-0 top-1.5 h-1 rounded-full bg-brand-gradient" style={{ width: `${percent}%` }} />
            <div className="absolute top-0.5 h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-white opacity-100 shadow" style={{ left: `${percent}%` }} />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button onClick={togglePlay} className="grid h-10 w-10 place-items-center rounded-lg text-white transition hover:bg-white/15 sm:h-9 sm:w-9" aria-label={playing ? "Pausar" : "Reproduzir"}>
              {playing ? <Pause className="h-5 w-5 fill-current" /> : <Play className="h-5 w-5 fill-current" />}
            </button>
            <button onClick={() => seek(-10)} className="grid h-10 w-10 place-items-center rounded-lg text-white/85 transition hover:bg-white/15 sm:h-9 sm:w-9" aria-label="Voltar 10 segundos"><Rewind className="h-4 w-4" /></button>
            <button onClick={() => seek(10)} className="grid h-10 w-10 place-items-center rounded-lg text-white/85 transition hover:bg-white/15 sm:h-9 sm:w-9" aria-label="Avançar 10 segundos"><FastForward className="h-4 w-4" /></button>

            <div className="group/vol flex items-center gap-2">
              <button onClick={() => setMuted((v) => !v)} className="grid h-10 w-10 place-items-center rounded-lg text-white/85 transition hover:bg-white/15 sm:h-9 sm:w-9" aria-label="Mudo">{volumeIcon}</button>
              <input type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} onChange={(e) => { const value = Number(e.target.value); setVolume(value); setMuted(value === 0); if (videoRef.current) { videoRef.current.volume = value; videoRef.current.muted = value === 0; } }} className="w-12 opacity-100 sm:w-20" aria-label="Volume" />
              <div className="relative">
                <button
                  onClick={() => void applyBoost(boost > 1.01 ? 1 : DEFAULT_BOOST_GAIN)}
                  className={cn("rounded-md px-2 py-1 text-[10px] font-semibold transition", boost > 1.01 ? "bg-amber-400/20 text-amber-200" : "text-white/70 hover:bg-white/10 hover:text-white")}
                  aria-label={boost > 1.01 ? "Desligar reforço de áudio" : "Ligar reforço de áudio"}
                  title="Reforço de voz (usa processamento no navegador; pode aumentar ruído)"
                >
                  {boost > 1.01 ? `VOZ ${Math.round(boost * 100)}%` : "VOZ"}
                </button>
                {boost > 1.01 && (
                  <div className="absolute bottom-10 left-0 z-20 w-52 rounded-xl border border-white/10 bg-[#12141c]/95 p-3 text-[11px] text-white/80 shadow-2xl backdrop-blur">
                    <p className="mb-2 font-semibold text-white">Reforço de voz</p>
                    <input type="range" min={100} max={Math.round(MAX_BOOST_GAIN * 100)} step={25} value={Math.round(boost * 100)} onChange={(e) => void applyBoost(Number(e.target.value) / 100)} className="w-full" aria-label="Nível do reforço de voz" />
                    <p className="mt-2 leading-relaxed text-white/50">Aumenta o ganho e comprime picos. Não remove barulho externo; use um volume confortável.</p>
                  </div>
                )}
              </div>
            </div>

            <span className="ml-1 font-mono text-[11px] tabular-nums text-white/80 sm:text-xs">{formatTime(currentTime)} <span className="text-white/40">/ {formatTime(duration)}</span></span>

            <div className="ml-auto flex items-center gap-1">
              {saving && <span className="mr-2 hidden items-center gap-1 text-[10px] text-white/50 sm:flex"><Loader2 className="h-3 w-3 animate-spin" /> salvando</span>}
              <div className="mr-1 flex items-center gap-0.5 border-r border-white/15 pr-1">
                <button
                  onClick={() => { if (lesson.prevLessonId) void goToLesson(lesson.prevLessonId); }}
                  disabled={!lesson.prevLessonId}
                  className="grid h-10 w-10 place-items-center rounded-lg text-white/85 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-30 sm:h-9 sm:w-9"
                  aria-label="Aula anterior"
                  title="Aula anterior"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  onClick={() => { if (lesson.nextLessonId) void goToLesson(lesson.nextLessonId); }}
                  disabled={!lesson.nextLessonId}
                  className="grid h-10 w-10 place-items-center rounded-lg text-white/85 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-30 sm:h-9 sm:w-9"
                  aria-label="Próxima aula"
                  title="Próxima aula"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <div className="relative">
                <button onClick={() => setMenu(menu === "speed" ? null : "speed")} className="flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-white/85 transition hover:bg-white/15 sm:h-9" aria-label="Velocidade">
                  <Gauge className="h-4 w-4" /> <span className="hidden sm:inline">{rate}x</span>
                </button>
                {menu === "speed" && (
                  <div className="absolute bottom-12 right-0 w-36 rounded-xl border border-white/10 bg-[#12141c]/95 p-1.5 shadow-2xl backdrop-blur">
                    <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-white/40">Velocidade</p>
                    {SPEEDS.map((speed) => (
                      <button key={speed} onClick={() => { if (videoRef.current) videoRef.current.playbackRate = speed; setRate(speed); setMenu(null); }} className={cn("flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs text-white/80 hover:bg-white/10", speed === rate && "text-brand-300")}>
                        {speed}x {speed === rate && <Check className="h-3.5 w-3.5" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="relative">
                <button onClick={() => setMenu(menu === "quality" ? null : "quality")} className="flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-white/85 transition hover:bg-white/15 sm:h-9" aria-label="Qualidade">
                  <Settings2 className="h-4 w-4" /> <span className="hidden sm:inline">Qualidade</span>
                </button>
                {menu === "quality" && (
                  <div className="absolute bottom-12 right-0 w-56 rounded-xl border border-white/10 bg-[#12141c]/95 p-3 text-xs text-white/80 shadow-2xl backdrop-blur">
                    <p className="mb-2 font-bold text-white">Original</p>
                    <p className="leading-relaxed text-white/50">Esta aula possui uma única versão de vídeo. A qualidade é selecionada automaticamente.</p>
                  </div>
                )}
              </div>
              {pipSupported && (
                <button onClick={() => void togglePictureInPicture()} className={cn("grid h-10 w-10 place-items-center rounded-lg transition hover:bg-white/15 sm:h-9 sm:w-9", pictureInPicture ? "text-brand-300" : "text-white/85")} aria-label={pictureInPicture ? "Sair do Picture-in-Picture" : "Assistir em Picture-in-Picture"} title="Picture-in-Picture (continue assistindo enquanto anota)">
                  <PictureInPicture2 className="h-4 w-4" />
                </button>
              )}
              <button onClick={() => void toggleFullscreen()} className="grid h-10 w-10 place-items-center rounded-lg text-white/85 transition hover:bg-white/15 sm:h-9 sm:w-9" aria-label={fullscreen ? "Sair da tela cheia" : "Tela cheia"}>
                {fullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Ações abaixo do player */}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant={completed ? "subtle" : "ghost"} onClick={() => void saveProgress(positionRef.current || (videoRef.current?.currentTime ?? currentTime), { force: true, markCompleted: true, explicit: true, refresh: true })} disabled={completed}>
          <CheckCircle2 className="h-4 w-4" /> {completed ? "Aula concluída" : "Marcar como concluída"}
        </Button>
        <LessonNotes
          lessonId={lesson.id}
          lessonTitle={lesson.title}
          getCurrentTime={() => videoRef.current?.currentTime ?? currentTime}
          pictureInPicture={pictureInPicture}
          pictureInPictureSupported={pipSupported}
          onTogglePictureInPicture={() => void togglePictureInPicture()}
        />
        {lesson.nextLessonId ? (
          <Button onClick={() => void goToLesson(lesson.nextLessonId!)}>
            Próxima aula <SkipForward className="h-4 w-4" />
          </Button>
        ) : (
          <Link href={`/modulos/${lesson.module.id}`} className="btn-ghost">Voltar ao módulo <ListVideo className="h-4 w-4" /></Link>
        )}
        <div className="ml-auto flex gap-2">
          {lesson.prevLessonId && <Button variant="ghost" onClick={() => void goToLesson(lesson.prevLessonId!)}><ChevronLeft className="h-4 w-4" /> Anterior</Button>}
          <Badge tone="neutral">Atalhos: espaço · ← → · J L · F · M</Badge>
        </div>
      </div>

      {/* Assistente de estudos (piloto): só existe quando a flag está ligada. */}
      {aiAssistantEnabled && (
        <AiStudyAssistant key={lesson.id} lessonId={lesson.id} lessonTitle={lesson.title} videoRef={videoRef} />
      )}
    </div>
  );
}
