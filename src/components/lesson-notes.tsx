"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Clock3, Eraser, Loader2, Maximize2, Minimize2, PenLine, Pencil, PictureInPicture2,
  Plus, Trash2, Undo2, X,
} from "lucide-react";
import { apiFetch, formatTime } from "@/lib/client/api";
import { Button, Textarea } from "./ui";
import { cn } from "@/lib/cn";

export type LessonNote = {
  id: string;
  content: string;
  drawing: string | null;
  positionSec: number | null;
  createdAt: string;
  updatedAt: string;
};

const COLORS = ["#f8fafc", "#f472b6", "#facc15", "#34d399", "#60a5fa", "#fb923c"];
const SIZES = [3, 6, 12];
const CANVAS_WIDTH = 1600;
const CANVAS_HEIGHT = 900;
const MAX_DRAWING_CHARS = 2_500_000;

export function LessonNotes({
  lessonId,
  lessonTitle,
  getCurrentTime,
  pictureInPicture,
  pictureInPictureSupported,
  onTogglePictureInPicture,
}: {
  lessonId: string;
  lessonTitle: string;
  getCurrentTime?: () => number;
  pictureInPicture?: boolean;
  pictureInPictureSupported?: boolean;
  onTogglePictureInPicture?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [notes, setNotes] = useState<LessonNote[]>([]);
  const [content, setContent] = useState("");
  const [positionSec, setPositionSec] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [color, setColor] = useState(COLORS[0]!);
  const [brushSize, setBrushSize] = useState(SIZES[1]!);
  const [eraser, setEraser] = useState(false);
  const [hasDrawing, setHasDrawing] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const historyRef = useRef<string[]>([]);
  const blankRef = useRef<string>("");
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const timeRef = useRef<() => number>(() => 0);
  timeRef.current = getCurrentTime ?? (() => 0);

  const loadNotes = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch<{ notes: LessonNote[] }>(`/api/notes?lessonId=${encodeURIComponent(lessonId)}`);
      setNotes(data.notes ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível carregar as anotações.");
    } finally {
      setLoading(false);
    }
  }, [lessonId]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    blankRef.current = canvas.toDataURL("image/png");
    historyRef.current = [];
    setCanUndo(false);
    setHasDrawing(false);
    setEditingId(null);
    setContent("");
    setPositionSec(null);
    setError("");
    setNotice("");
    setExpanded(false);
  }, [open]);

  function configureContext(scale: number) {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return null;
    ctx.globalCompositeOperation = eraser ? "destination-out" : "source-over";
    ctx.strokeStyle = eraser ? "rgba(0,0,0,1)" : color;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = brushSize * scale;
    return ctx;
  }

  function pointFrom(event: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    return {
      x: (event.clientX - rect.left) * scale,
      y: (event.clientY - rect.top) * scale,
      scale,
    };
  }

  function pushHistory() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    historyRef.current = [...historyRef.current.slice(-14), canvas.toDataURL("image/png")];
    setCanUndo(true);
  }

  function startDrawing(event: React.PointerEvent<HTMLCanvasElement>) {
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Alguns navegadores não permitem captura em eventos sintéticos; o traço continua válido.
    }
    pushHistory();
    const point = pointFrom(event);
    const ctx = configureContext(point.scale);
    if (!ctx) return;
    ctx.beginPath();
    ctx.arc(point.x, point.y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    drawingRef.current = true;
    lastPointRef.current = { x: point.x, y: point.y };
    setHasDrawing(true);
  }

  function moveDrawing(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const point = pointFrom(event);
    const ctx = configureContext(point.scale);
    if (!ctx) return;
    const last = lastPointRef.current ?? point;
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
    lastPointRef.current = { x: point.x, y: point.y };
  }

  function endDrawing(event: React.PointerEvent<HTMLCanvasElement>) {
    drawingRef.current = false;
    lastPointRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function undoDrawing() {
    const snapshot = historyRef.current.pop();
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!snapshot || !canvas || !ctx) return;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const image = new Image();
    image.onload = () => {
      ctx.drawImage(image, 0, 0);
      setHasDrawing(snapshot !== blankRef.current);
    };
    image.src = snapshot;
    setCanUndo(historyRef.current.length > 0);
  }

  function clearDrawing() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    pushHistory();
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawing(false);
  }

  function loadDrawing(dataUrl: string | null) {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    historyRef.current = [];
    setCanUndo(false);
    if (!dataUrl) {
      setHasDrawing(false);
      return;
    }
    const image = new Image();
    image.onload = () => {
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      setHasDrawing(true);
    };
    image.src = dataUrl;
  }

  function resetEditor() {
    setEditingId(null);
    setContent("");
    setPositionSec(null);
    setError("");
    loadDrawing(null);
  }

  function startNew() {
    resetEditor();
    setPositionSec(Math.floor(timeRef.current()));
  }

  function insertTimestamp() {
    const seconds = Math.floor(timeRef.current());
    setPositionSec(seconds);
    const stamp = `[${formatTime(seconds)}]`;
    setContent((current) => `${current}${current && !current.endsWith(" ") ? " " : ""}${stamp} `);
  }

  function editNote(note: LessonNote) {
    setEditingId(note.id);
    setContent(note.content);
    setPositionSec(note.positionSec);
    setError("");
    setNotice("");
    loadDrawing(note.drawing);
  }

  async function saveNote() {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const drawing = hasDrawing ? canvasRef.current?.toDataURL("image/png") ?? null : null;
      if (drawing && drawing.length > MAX_DRAWING_CHARS) {
        throw new Error("O desenho ficou muito grande. Use menos traços e tente novamente.");
      }
      const message = editingId ? "Anotação atualizada." : "Anotação salva.";
      if (editingId) {
        await apiFetch(`/api/notes/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify({ content, drawing, positionSec }),
        });
      } else {
        await apiFetch("/api/notes", {
          method: "POST",
          body: JSON.stringify({ lessonId, content, drawing, positionSec }),
        });
      }
      resetEditor();
      setNotice(message);
      await loadNotes();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível salvar a anotação.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteNote(note: LessonNote) {
    if (!window.confirm("Excluir esta anotação?")) return;
    setError("");
    try {
      await apiFetch(`/api/notes/${note.id}`, { method: "DELETE" });
      if (editingId === note.id) resetEditor();
      setNotice("Anotação excluída.");
      await loadNotes();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível excluir a anotação.");
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button variant="ghost" aria-label="Abrir anotações da aula">
          <PenLine className="h-4 w-4" /> Anotações
          {notes.length > 0 && (
            <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand-500/25 px-1 text-[10px] font-bold text-brand-100">
              {notes.length}
            </span>
          )}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm" />
        <Dialog.Content className={cn(
          "fixed z-50 flex flex-col overflow-hidden border border-surface-border bg-[#12141c] pb-[env(safe-area-inset-bottom)] shadow-[0_40px_120px_-30px_rgba(0,0,0,1)] transition-all duration-200 focus:outline-none",
          expanded
            ? "inset-0 h-[100dvh] w-screen rounded-none"
            : "left-1/2 top-1/2 max-h-[92dvh] w-[min(96vw,1060px)] -translate-x-1/2 -translate-y-1/2 rounded-2xl",
        )}>
          <div className="flex items-start justify-between gap-4 border-b border-surface-border px-5 py-4 sm:px-6">
            <div className="min-w-0">
              <Dialog.Title className="font-display text-lg font-bold text-ink">Anotações da aula</Dialog.Title>
              <Dialog.Description className="mt-1 truncate text-xs text-ink-muted">
                {lessonTitle} · escreva, desenhe e salve no horário em que está assistindo.
              </Dialog.Description>
            </div>
            <div className="flex shrink-0 gap-2">
              {onTogglePictureInPicture && pictureInPictureSupported !== false && (
                <button
                  onClick={onTogglePictureInPicture}
                  aria-label={pictureInPicture ? "Sair do Picture-in-Picture" : "Assistir em Picture-in-Picture"}
                  title={pictureInPicture ? "Voltar ao player" : "Continuar assistindo em uma janela flutuante"}
                  className={cn(
                    "flex h-10 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition sm:h-9",
                    pictureInPicture
                      ? "border-brand-400 bg-brand-500/15 text-brand-200"
                      : "border-surface-border bg-surface/70 text-ink-muted hover:border-brand-500/40 hover:text-ink",
                  )}
                >
                  <PictureInPicture2 className="h-4 w-4" />
                  <span className="hidden sm:inline">{pictureInPicture ? "Sair do PiP" : "Assistir em PiP"}</span>
                </button>
              )}
              <button
                onClick={() => setExpanded((value) => !value)}
                className="btn-ghost h-10 w-10 p-0 sm:h-9 sm:w-9"
                aria-label={expanded ? "Reduzir anotações" : "Expandir anotações para tela inteira"}
              >
                {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
              <Dialog.Close asChild>
                <button className="btn-ghost h-10 w-10 p-0 sm:h-9 sm:w-9" aria-label="Fechar anotações"><X className="h-4 w-4" /></button>
              </Dialog.Close>
            </div>
          </div>

          <div className={cn(
            "grid flex-1 gap-5 overflow-y-auto p-5 sm:p-6",
            expanded ? "lg:grid-cols-[minmax(0,1fr)_280px]" : "lg:grid-cols-[minmax(0,1fr)_300px]",
          )}>
            <div className="min-w-0 space-y-4">
              {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-200">{error}</div>}
              {notice && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-200">{notice}</div>}

              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <label className="label mb-0" htmlFor="note-text">Texto</label>
                  <button onClick={insertTimestamp} className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-brand-300 transition hover:text-brand-200">
                    <Clock3 className="h-3.5 w-3.5" /> Inserir horário atual {positionSec !== null && `(${formatTime(positionSec)})`}
                  </button>
                </div>
                <Textarea
                  id="note-text"
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  placeholder="Ex.: a fórmula da derivada vista em 08:12…"
                  className="min-h-24"
                />
              </div>

              <div>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="label mb-0 mr-1">Desenho</span>
                  {COLORS.map((item) => (
                    <button
                      key={item}
                      onClick={() => { setColor(item); setEraser(false); }}
                      aria-label={`Cor ${item}`}
                      className={cn("h-6 w-6 rounded-full border-2 transition", !eraser && color === item ? "border-white scale-110" : "border-transparent opacity-70 hover:opacity-100")}
                      style={{ backgroundColor: item }}
                    />
                  ))}
                  <span className="mx-1 h-5 w-px bg-surface-border" />
                  {SIZES.map((size) => (
                    <button
                      key={size}
                      onClick={() => setBrushSize(size)}
                      aria-label={`Pincel ${size}`}
                      className={cn("grid h-7 w-7 place-items-center rounded-lg border transition", brushSize === size && !eraser ? "border-brand-400 bg-brand-500/15" : "border-surface-border hover:border-brand-500/40")}
                    >
                      <span className="rounded-full bg-current" style={{ width: Math.max(3, size / 1.5), height: Math.max(3, size / 1.5) }} />
                    </button>
                  ))}
                  <button
                    onClick={() => setEraser((value) => !value)}
                    aria-label="Borracha"
                    className={cn("grid h-7 w-7 place-items-center rounded-lg border transition", eraser ? "border-brand-400 bg-brand-500/15 text-brand-200" : "border-surface-border text-ink-muted hover:border-brand-500/40")}
                  >
                    <Eraser className="h-4 w-4" />
                  </button>
                  <button onClick={undoDrawing} disabled={!canUndo} aria-label="Desfazer traço" className="grid h-7 w-7 place-items-center rounded-lg border border-surface-border text-ink-muted transition hover:border-brand-500/40 disabled:opacity-40">
                    <Undo2 className="h-4 w-4" />
                  </button>
                  <button onClick={clearDrawing} disabled={!hasDrawing} aria-label="Limpar desenho" className="grid h-7 w-7 place-items-center rounded-lg border border-surface-border text-ink-muted transition hover:border-brand-500/40 disabled:opacity-40">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => setExpanded((value) => !value)}
                    aria-label={expanded ? "Reduzir área de desenho" : "Expandir desenho para tela inteira"}
                    title={expanded ? "Reduzir" : "Expandir para tela inteira"}
                    className="grid h-7 w-7 place-items-center rounded-lg border border-brand-500/40 text-brand-200 transition hover:bg-brand-500/15"
                  >
                    {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                  </button>
                </div>
                <canvas
                  ref={canvasRef}
                  width={CANVAS_WIDTH}
                  height={CANVAS_HEIGHT}
                  onPointerDown={startDrawing}
                  onPointerMove={moveDrawing}
                  onPointerUp={endDrawing}
                  onPointerCancel={endDrawing}
                  className="h-auto w-full cursor-crosshair touch-none rounded-xl border border-surface-border bg-[#0c0e14]"
                  aria-label="Área de desenho da anotação"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => void saveNote()} disabled={saving || (!content.trim() && !hasDrawing)} loading={saving}>
                  {editingId ? "Atualizar anotação" : "Salvar anotação"}
                </Button>
                <Button variant="ghost" onClick={startNew}><Plus className="h-4 w-4" /> Nova</Button>
                {editingId && <Button variant="bare" onClick={startNew}>Cancelar edição</Button>}
              </div>
            </div>

            <div className="min-w-0 lg:border-l lg:border-surface-border lg:pl-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-ink">Salvas nesta aula</h3>
                <span className="text-[11px] text-ink-faint">{notes.length}</span>
              </div>
              {loading ? (
                <div className="flex items-center gap-2 py-8 text-xs text-ink-muted"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</div>
              ) : notes.length === 0 ? (
                <p className="rounded-xl border border-dashed border-surface-border px-4 py-8 text-center text-xs leading-relaxed text-ink-muted">
                  Nenhuma anotação ainda. Escreva ou desenhe ao lado e salve.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {notes.map((note) => (
                    <div key={note.id} className={cn("rounded-xl border p-3 transition", editingId === note.id ? "border-brand-500/60 bg-brand-500/10" : "border-surface-border bg-canvas/50")}>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {note.positionSec !== null && <BadgeTime seconds={note.positionSec} />}
                          <span className="text-[10px] text-ink-faint">{new Date(note.createdAt).toLocaleDateString("pt-BR")}</span>
                        </div>
                        <div className="flex gap-1">
                          <button onClick={() => editNote(note)} aria-label="Editar anotação" className="grid h-7 w-7 place-items-center rounded-lg text-ink-faint transition hover:bg-white/5 hover:text-brand-200"><Pencil className="h-3.5 w-3.5" /></button>
                          <button onClick={() => void deleteNote(note)} aria-label="Excluir anotação" className="grid h-7 w-7 place-items-center rounded-lg text-ink-faint transition hover:bg-red-500/10 hover:text-red-300"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </div>
                      {note.content && <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-ink">{note.content}</p>}
                      {note.drawing && (
                        <img src={note.drawing} alt="Desenho da anotação" className="mt-2 max-h-28 w-full rounded-lg border border-surface-border bg-[#0c0e14] object-contain" />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function BadgeTime({ seconds }: { seconds: number }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-brand-500/25 bg-brand-500/10 px-2 py-0.5 text-[10px] font-bold text-brand-200">
      <Clock3 className="h-2.5 w-2.5" /> {formatTime(seconds)}
    </span>
  );
}
