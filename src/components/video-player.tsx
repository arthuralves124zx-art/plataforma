"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check, CheckCircle2, ChevronLeft, ChevronRight, FastForward, Gauge, ListVideo,
  Loader2, Maximize, Minimize, Pause, PictureInPicture2, Play, Rewind, Settings2,
  SkipForward, Volume1, Volume2, VolumeX,
} from "lucide-react";
import { apiFetch, formatTime } from "@/lib/client/api";
import { Badge, Button } from "./ui";
import { LessonNotes } from "./lesson-notes";
import { cn } from "@/lib/cn";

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

export function VideoPlayer({ lesson }: { lesson: PlayerLesson }) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef({ last: 0, saving: false, completed: Boolean(lesson.progress?.completed) });
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(lesson.durationSec ?? 0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [pictureInPicture, setPictureInPicture] = useState(false);
  const [pipSupported, setPipSupported] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [menu, setMenu] = useState<"speed" | "quality" | null>(null);
  const [completed, setCompleted] = useState(Boolean(lesson.progress?.completed));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [resumeHint, setResumeHint] = useState<number | null>(null);

  const saveProgress = useCallback(async (position: number, force = false, markCompleted = false) => {
    if (!Number.isFinite(position) || position < 0) return;
    if (!force && Math.abs(position - saveRef.current.last) < 5) return;
    if (saveRef.current.saving) return;
    saveRef.current.saving = true;
    saveRef.current.last = position;
    setSaving(true);
    try {
      await apiFetch("/api/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lessonId: lesson.id,
          positionSec: Math.floor(position),
          durationSec: duration || undefined,
          completed: markCompleted || undefined,
        }),
      });
      if (markCompleted) {
        saveRef.current.completed = true;
        setCompleted(true);
      }
    } catch {
      // Falha de rede não interrompe a reprodução; nova tentativa no próximo tick.
    } finally {
      saveRef.current.saving = false;
      setSaving(false);
    }
  }, [lesson.id, duration]);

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
    if (resume > 5) setResumeHint(resume);

    const onLoaded = () => {
      setDuration(video.duration || lesson.durationSec || 0);
      if (resume > 5 && resume < (video.duration || Infinity) - 10) {
        video.currentTime = resume;
        setCurrentTime(resume);
      }
      setLoading(false);
    };
    const onTime = () => {
      setCurrentTime(video.currentTime);
      if (video.buffered.length) setBuffered(video.buffered.end(video.buffered.length - 1));
      void saveProgress(video.currentTime);
      if (!saveRef.current.completed && video.duration && video.currentTime / video.duration >= 0.95) {
        void saveProgress(video.currentTime, true, true);
      }
    };
    const onEnded = () => {
      setPlaying(false);
      void saveProgress(video.duration || 0, true, true);
    };
    const onError = () => {
      setLoading(false);
      setMessage("Não foi possível carregar o vídeo. Verifique a conexão e tente novamente.");
    };
    const onEnterPip = () => setPictureInPicture(true);
    const onLeavePip = () => setPictureInPicture(false);
    const onWebkitPip = () => {
      setPictureInPicture((video as WebkitVideo).webkitPresentationMode === "picture-in-picture");
    };
    video.addEventListener("loadedmetadata", onLoaded);
    video.addEventListener("timeupdate", onTime);
    video.addEventListener("ended", onEnded);
    video.addEventListener("error", onError);
    video.addEventListener("enterpictureinpicture", onEnterPip);
    video.addEventListener("leavepictureinpicture", onLeavePip);
    video.addEventListener("webkitpresentationmodechanged", onWebkitPip);
    video.addEventListener("play", () => setPlaying(true));
    video.addEventListener("pause", () => setPlaying(false));
    video.addEventListener("waiting", () => setLoading(true));
    video.addEventListener("playing", () => setLoading(false));
    return () => {
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("error", onError);
      video.removeEventListener("enterpictureinpicture", onEnterPip);
      video.removeEventListener("leavepictureinpicture", onLeavePip);
      video.removeEventListener("webkitpresentationmodechanged", onWebkitPip);
      void saveProgress(video.currentTime, true);
    };
  }, [lesson.id, lesson.progress?.positionSec, lesson.durationSec, saveProgress]);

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
    setCurrentTime(video.currentTime);
  };

  return (
    <div className="space-y-4">
      <div
        ref={containerRef}
        className="video-frame group relative aspect-video w-full overflow-hidden rounded-2xl border border-surface-border bg-black shadow-[0_30px_80px_-40px_rgba(0,0,0,1)]"
        onMouseMove={() => { setControlsVisible(true); restartHideTimer(); }}
        onMouseLeave={() => { if (playing) setControlsVisible(false); }}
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
            </div>

            <span className="ml-1 font-mono text-[11px] tabular-nums text-white/80 sm:text-xs">{formatTime(currentTime)} <span className="text-white/40">/ {formatTime(duration)}</span></span>

            <div className="ml-auto flex items-center gap-1">
              {saving && <span className="mr-2 hidden items-center gap-1 text-[10px] text-white/50 sm:flex"><Loader2 className="h-3 w-3 animate-spin" /> salvando</span>}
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
        <Button variant={completed ? "subtle" : "ghost"} onClick={() => void saveProgress(videoRef.current?.currentTime ?? currentTime, true, true)} disabled={completed}>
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
          <Button onClick={() => { void saveProgress(currentTime, true); router.push(`/assistir/${lesson.nextLessonId}`); }}>
            Próxima aula <SkipForward className="h-4 w-4" />
          </Button>
        ) : (
          <Link href={`/modulos/${lesson.module.id}`} className="btn-ghost">Voltar ao módulo <ListVideo className="h-4 w-4" /></Link>
        )}
        <div className="ml-auto flex gap-2">
          {lesson.prevLessonId && <Link href={`/assistir/${lesson.prevLessonId}`} className="btn-ghost"><ChevronLeft className="h-4 w-4" /> Anterior</Link>}
          <Badge tone="neutral">Atalhos: espaço · ← → · J L · F · M</Badge>
        </div>
      </div>
    </div>
  );
}
