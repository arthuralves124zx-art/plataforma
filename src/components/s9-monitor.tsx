"use client";

import { useCallback, useEffect, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  Cloud,
  ExternalLink,
  FileText,
  HardDrive,
  Info,
  Loader2,
  Pause,
  Play,
  RadioTower,
  RefreshCw,
  Server,
  Wifi,
  XCircle,
} from "lucide-react";
import { apiFetch, ApiRequestError } from "@/lib/client/api";
import { Alert, Badge, Button, Card, SectionHeading } from "@/components/ui";
import { cn } from "@/lib/cn";
import type { S9Check, S9CheckStatus, S9MonitorSnapshot } from "@/lib/s9-monitor/types";

const REFRESH_MS = 30_000;

type Tone = "green" | "red" | "amber" | "neutral" | "brand" | "aqua";

const STATUS_META: Record<S9CheckStatus, { label: string; tone: Tone; icon: LucideIcon }> = {
  pass: { label: "OK", tone: "green", icon: CheckCircle2 },
  fail: { label: "Falha", tone: "red", icon: XCircle },
  warn: { label: "Atenção", tone: "amber", icon: AlertTriangle },
  info: { label: "Info", tone: "neutral", icon: Info },
};

const OVERALL_META: Record<S9MonitorSnapshot["overall"], { label: string; tone: Tone; icon: LucideIcon }> = {
  ok: { label: "Operacional", tone: "green", icon: CheckCircle2 },
  warn: { label: "Com alertas", tone: "amber", icon: AlertTriangle },
  fail: { label: "Fora do ar", tone: "red", icon: XCircle },
};

const CHECK_ICONS: Record<string, LucideIcon> = {
  "ssh-local": Server,
  lan: Wifi,
  tunnel: Cloud,
  drive: Cloud,
  cloudflared: RadioTower,
  "tunnel-log": FileText,
  disk: HardDrive,
  battery: BatteryCharging,
};

function formatCheckedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium" }).format(date);
}

function percentOf(check: S9Check): number | null {
  if (check.id !== "disk" && check.id !== "battery") return null;
  const match = check.detail.match(/(\d{1,3})%/);
  if (!match) return null;
  return Math.max(0, Math.min(100, Number(match[1])));
}

function percentTone(check: S9Check, percent: number): string {
  if (check.id === "disk") return percent > 85 ? "bg-red-400/80" : percent > 70 ? "bg-amber-400/80" : "bg-emerald-400/80";
  return percent < 20 ? "bg-red-400/80" : percent < 40 ? "bg-amber-400/80" : "bg-emerald-400/80";
}

export function S9MonitorPanel() {
  const [snapshot, setSnapshot] = useState<S9MonitorSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<S9MonitorSnapshot>("/api/admin/s9-monitor", force ? { method: "POST" } : {});
      setSnapshot(data);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Não foi possível consultar o monitor do S9.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!auto) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(false);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [auto, load]);

  const overall = snapshot ? OVERALL_META[snapshot.overall] : null;

  return (
    <div className="space-y-8">
      <SectionHeading
        eyebrow="Infraestrutura"
        title="Monitor do S9"
        description="Checagens passivas do Lumina no celular (Termux): app local, LAN, túnel, cloudflared, disco e bateria. Nenhum reparo automático é executado."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={auto ? "subtle" : "ghost"}
              size="sm"
              onClick={() => setAuto((value) => !value)}
              title={auto ? "Pausar atualização automática" : "Retomar atualização automática"}
            >
              {auto ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {auto ? "Auto 30s" : "Auto pausado"}
            </Button>
            <Button type="button" size="sm" loading={loading} onClick={() => void load(true)}>
              {!loading && <RefreshCw className="h-3.5 w-3.5" />}
              {loading ? "Checando..." : "Checar agora"}
            </Button>
          </div>
        }
      />

      {error && <Alert>{error}</Alert>}

      {!snapshot ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            {[0, 1, 2].map((item) => (
              <div key={item} className="card h-28 animate-pulse bg-white/[.03]" />
            ))}
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2, 3, 4, 5, 6].map((item) => (
              <div key={item} className="card h-32 animate-pulse bg-white/[.03]" />
            ))}
          </div>
          <p className="flex items-center gap-2 text-xs text-ink-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Coletando o primeiro snapshot via SSH/HTTP…
          </p>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Card className="p-5">
              <p className="eyebrow">Status geral</p>
              <div className="mt-2 flex items-center gap-2">
                {overall && (
                  <span
                    className={cn(
                      "grid h-7 w-7 place-items-center rounded-full border",
                      snapshot.overall === "ok" && "border-emerald-500/25 bg-emerald-500/10 text-emerald-300",
                      snapshot.overall === "warn" && "border-amber-500/25 bg-amber-500/10 text-amber-300",
                      snapshot.overall === "fail" && "border-red-500/25 bg-red-500/10 text-red-300",
                    )}
                  >
                    <overall.icon className="h-4 w-4" />
                  </span>
                )}
                <span className="font-display text-xl font-bold">{overall?.label ?? "—"}</span>
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                S9 · {snapshot.host} · monitor passivo
              </p>
            </Card>

            <Card className="p-5">
              <p className="eyebrow">Última checagem</p>
              <p className="mt-2 font-display text-lg font-bold">{formatCheckedAt(snapshot.checkedAt)}</p>
              <p className="mt-1 text-xs text-ink-muted">
                {snapshot.summary.pass} ok · {snapshot.summary.fail} falhas · {snapshot.summary.warn} alertas ·{" "}
                {(snapshot.durationMs / 1000).toFixed(1)}s
              </p>
            </Card>

            <Card className="p-5">
              <p className="eyebrow">Túnel público</p>
              <a
                href={snapshot.tunnelUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 flex items-center gap-1.5 break-all font-display text-lg font-bold text-brand-200 hover:text-brand-100"
              >
                {snapshot.tunnelUrl.replace(/^https?:\/\//, "")}
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              </a>
              <p className="mt-1 text-xs text-ink-muted">Named Tunnel · URL fixa</p>
            </Card>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {snapshot.checks.map((check) => {
              const meta = STATUS_META[check.status];
              const Icon = CHECK_ICONS[check.id] ?? Activity;
              const percent = percentOf(check);
              return (
                <Card key={check.id} className="flex flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-surface-border bg-white/5 text-brand-200">
                        <Icon className="h-4 w-4" />
                      </span>
                      <p className="truncate text-sm font-semibold">{check.label}</p>
                    </div>
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                  </div>

                  <p className="mt-3 flex-1 break-words text-xs leading-relaxed text-ink-muted">{check.detail}</p>

                  {percent !== null && (
                    <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/8">
                      <div
                        className={cn("h-full rounded-full transition-all duration-500", percentTone(check, percent))}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  )}

                  <div className="mt-3 flex items-center justify-between text-[11px] text-ink-faint">
                    <span>latência {check.latencyMs} ms</span>
                    <meta.icon className={cn("h-3.5 w-3.5", check.status === "fail" && "text-red-300", check.status === "warn" && "text-amber-300", check.status === "pass" && "text-emerald-300")} />
                  </div>
                </Card>
              );
            })}
          </div>

          <p className="text-xs text-ink-muted">
            Atualização automática a cada 30s com a aba visível. O cache do servidor dura 20s. Este monitor apenas
            observa — não reinicia processos, não roda build e não altera o S9.
          </p>
        </>
      )}
    </div>
  );
}
