import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { S9Check, S9CheckId, S9CheckStatus, S9MonitorSnapshot } from "./types";

/**
 * Monitor PASSIVO do S9 (Termux) — mesma lógica do script
 * `lumina-s9-monitor.ps1`, agora exposta em TypeScript para o painel /admin/monitor.
 * Somente observa e reporta: nenhum auto-reparo, npm, build ou restart é executado.
 */

const SSH_HOST = process.env.S9_SSH_HOST ?? "192.168.0.5";
const SSH_PORT = Number(process.env.S9_SSH_PORT ?? 8022);
const SSH_USER = process.env.S9_SSH_USER ?? "u0_a301";
const SSH_KEY = process.env.S9_SSH_KEY ?? path.join(os.homedir(), ".ssh", "lumina_vps_ed25519");
const TUNNEL_URL = (process.env.S9_TUNNEL_URL ?? "https://luminn.stream").replace(/\/+$/, "");
const LOCAL_HEALTH_URL = process.env.S9_LOCAL_HEALTH_URL ?? "http://127.0.0.1:3000/api/health";
const LAN_HEALTH_URL = process.env.S9_LAN_HEALTH_URL ?? `http://${SSH_HOST}:3000/api/health`;
const CACHE_TTL_MS = Number(process.env.S9_CACHE_TTL_MS ?? 20_000);
const SSH_TIMEOUT_MS = 12_000;
const HTTP_TIMEOUT_MS = 15_000;

type SshResult = {
  ok: boolean;
  output: string;
  error: string;
  exitCode: number | null;
};

type CheckOutcome = { status: S9CheckStatus; detail: string };

let keyReady: Promise<boolean> | null = null;

function sshKeyAvailable(): Promise<boolean> {
  if (!keyReady) {
    keyReady = access(SSH_KEY)
      .then(() => true)
      .catch(() => false);
  }
  return keyReady;
}

function buildSshArgs(command: string): string[] {
  return [
    "-i",
    SSH_KEY,
    "-p",
    String(SSH_PORT),
    "-o",
    "BatchMode=yes",
    "-o",
    `ConnectTimeout=${Math.ceil(SSH_TIMEOUT_MS / 1000)}`,
    "-o",
    "StrictHostKeyChecking=no",
    "-o",
    `UserKnownHostsFile=${process.platform === "win32" ? "NUL" : "/dev/null"}`,
    "-o",
    "LogLevel=ERROR",
    `${SSH_USER}@${SSH_HOST}`,
    command,
  ];
}

function runSsh(command: string): Promise<SshResult> {
  return new Promise((resolve) => {
    execFile(
      "ssh",
      buildSshArgs(command),
      { timeout: SSH_TIMEOUT_MS, windowsHide: true, maxBuffer: 512 * 1024 },
      (error, stdout, stderr) => {
        const output = String(stdout ?? "").trim();
        const stderrText = String(stderr ?? "").trim();
        if (!error) {
          resolve({ ok: true, output, error: "", exitCode: 0 });
          return;
        }
        const rawCode = (error as NodeJS.ErrnoException).code;
        const exitCode = typeof rawCode === "number" ? rawCode : null;
        resolve({ ok: false, output, error: stderrText || error.message, exitCode });
      },
    );
  });
}

function sshErrorMessage(result: SshResult): string {
  const text = result.error || result.output;
  if (result.exitCode === 255) {
    if (/Permission denied|authentication failed/i.test(text)) return "autenticação SSH falhou";
    if (/Connection refused/i.test(text)) return "SSH recusado (sshd desligado?)";
    if (/timed out|timeout/i.test(text)) return "timeout de SSH";
    if (/No route to host|Network is unreachable/i.test(text)) return "rede inalcançável";
    if (/Could not resolve|Name or service not known/i.test(text)) return "host não resolvido";
    return "falha de conexão SSH";
  }
  if (result.exitCode === 127) return "comando remoto não encontrado";
  return (text || "SSH falhou").split("\n")[0].slice(0, 140);
}

function httpErrorDetail(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "AbortError") return "timeout";
    if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(error.message)) return "DNS não resolveu";
    if (/ECONNREFUSED/i.test(error.message)) return "conexão recusada";
    if (/certificate|TLS|SSL/i.test(error.message)) return "falha de TLS/certificado";
    if (/fetch failed/i.test(error.message)) return "conexão indisponível";
    return error.message.slice(0, 140);
  }
  return String(error).slice(0, 140);
}

async function fetchHealth(url: string, timeoutMs = HTTP_TIMEOUT_MS): Promise<{ status: number; body: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
    const body = await response.text();
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

async function runCheck(id: S9CheckId, label: string, run: () => Promise<CheckOutcome>): Promise<S9Check> {
  const started = Date.now();
  try {
    const outcome = await run();
    return { id, label, status: outcome.status, detail: outcome.detail, latencyMs: Date.now() - started };
  } catch (error) {
    return {
      id,
      label,
      status: "fail",
      detail: `Erro inesperado: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200),
      latencyMs: Date.now() - started,
    };
  }
}

async function checkSshLocal(): Promise<CheckOutcome> {
  const result = await runSsh(`curl -s -m 8 ${LOCAL_HEALTH_URL}`);
  if (!result.ok) {
    return { status: "fail", detail: sshErrorMessage(result) };
  }
  if (/"ok"\s*:\s*true/.test(result.output)) {
    return { status: "pass", detail: `app responde {"ok":true} em 127.0.0.1:3000` };
  }
  return {
    status: "fail",
    detail: `resposta inesperada: ${(result.output || "(vazio)").slice(0, 100)}`,
  };
}

async function checkLan(): Promise<CheckOutcome> {
  try {
    const response = await fetchHealth(LAN_HEALTH_URL, 10_000);
    if (response.status === 200 && /"ok"\s*:\s*true/.test(response.body)) {
      return { status: "pass", detail: `app responde {"ok":true} em ${LAN_HEALTH_URL}` };
    }
    return { status: "fail", detail: `HTTP ${response.status}: ${response.body.slice(0, 100)}` };
  } catch (error) {
    return { status: "fail", detail: httpErrorDetail(error) };
  }
}

async function checkTunnel(): Promise<CheckOutcome> {
  const url = `${TUNNEL_URL}/api/health`;
  try {
    const response = await fetchHealth(url, 20_000);
    if (response.status === 200 && /"ok"\s*:\s*true/.test(response.body)) {
      return { status: "pass", detail: `HTTP 200 {"ok":true} em ${TUNNEL_URL}` };
    }
    return { status: "fail", detail: `HTTP ${response.status}: ${response.body.slice(0, 100)}` };
  } catch (error) {
    return { status: "fail", detail: `túnel ${TUNNEL_URL}: ${httpErrorDetail(error)}` };
  }
}

async function checkCloudflared(): Promise<CheckOutcome> {
  const result = await runSsh(`pgrep -af 'cloudflared tunnel'`);
  if (result.ok) {
    const pids: string[] = [];
    for (const line of result.output.split("\n")) {
      const match = line.trim().match(/^(\d+)\s+(\S+)/);
      if (!match) continue;
      const executable = (match[2].split(/[\\/]/).pop() ?? "").trim();
      if (/^cloudflared/.test(executable)) pids.push(match[1]);
    }
    if (pids.length) {
      return { status: "pass", detail: `cloudflared ativo (PID ${pids.slice(0, 3).join(", ")})` };
    }
    return { status: "fail", detail: "nenhum processo \"cloudflared tunnel\" ativo — site fora do ar" };
  }
  if (result.exitCode === 255) {
    return { status: "fail", detail: `${sshErrorMessage(result)} — não foi possível verificar o cloudflared` };
  }
  if (result.exitCode === 127) {
    return { status: "warn", detail: "pgrep indisponível no Termux (verificação impossível)" };
  }
  return { status: "fail", detail: "nenhum processo \"cloudflared tunnel\" ativo — site fora do ar" };
}

async function checkTunnelLog(): Promise<CheckOutcome> {
  const result = await runSsh(
    `tail -n 200 ~/cloudflared.log 2>/dev/null | grep -o 'https://[a-z0-9.-]*' | sort -u; true`,
  );
  if (!result.ok) {
    return {
      status: "warn",
      detail: `leitura do log falhou (${sshErrorMessage(result)}) — informativo, não derruba o ciclo`,
    };
  }
  const urls = Array.from(new Set((result.output.match(/https:\/\/[a-z0-9.-]+/gi) ?? []).map((url) => url.replace(/\/+$/, ""))));
  const tryCloudflare = urls.find((url) => /\.trycloudflare\.com$/i.test(url));
  if (tryCloudflare) {
    return {
      status: "warn",
      detail: `URL trycloudflare (${tryCloudflare}) — possível fallback para Quick Tunnel, verifique manualmente`,
    };
  }
  if (urls.includes(TUNNEL_URL)) {
    return { status: "pass", detail: `URL do Named Tunnel confere (${TUNNEL_URL})` };
  }
  return { status: "info", detail: "nenhuma URL nas últimas 200 linhas (normal em Named Tunnel)" };
}

async function checkDisk(): Promise<CheckOutcome> {
  const result = await runSsh("df -h /data | tail -1");
  if (!result.ok) return { status: "fail", detail: sshErrorMessage(result) };
  const match = result.output.match(/(\d{1,3})%/);
  if (!match) {
    return { status: "warn", detail: `não foi possível interpretar df: ${result.output.slice(0, 100)}` };
  }
  const used = Number(match[1]);
  const line = result.output.replace(/\s+/g, " ").slice(0, 120);
  if (used > 85) return { status: "warn", detail: `uso ${used}% (>85%): ${line}` };
  return { status: "pass", detail: `uso ${used}%: ${line}` };
}

async function checkBattery(): Promise<CheckOutcome> {
  let percentage: number | null = null;
  let status: string | null = null;
  let source = "termux-battery-status";
  let lastError = "";

  const battery = await runSsh("termux-battery-status");
  if (battery.ok && battery.output.includes("{")) {
    try {
      const parsed = JSON.parse(battery.output) as { percentage?: number; status?: string };
      if (typeof parsed.percentage === "number") percentage = parsed.percentage;
      if (typeof parsed.status === "string") status = parsed.status;
    } catch {
      percentage = null;
    }
  } else if (!battery.ok) {
    lastError = sshErrorMessage(battery);
  }

  if (percentage === null) {
    const sysfs = await runSsh(
      "cat /sys/class/power_supply/battery/capacity 2>/dev/null; echo '---'; cat /sys/class/power_supply/battery/status 2>/dev/null",
    );
    source = "sysfs";
    if (sysfs.ok) {
      const [capacityPart, statusPart] = sysfs.output.split("---");
      const capacity = capacityPart?.trim().match(/^(\d{1,3})$/);
      if (capacity) percentage = Number(capacity[1]);
      const statusText = statusPart?.trim();
      if (statusText) status = statusText;
    } else if (!lastError) {
      lastError = sshErrorMessage(sysfs);
    }
  }

  if (percentage === null) {
    if (lastError) return { status: "fail", detail: `bateria: ${lastError}` };
    return {
      status: "warn",
      detail: "leitura indisponível no aparelho (termux-battery-status e sysfs não retornaram capacidade)",
    };
  }

  const label = `bateria ${percentage}%${status ? ` (${status})` : ""} via ${source}`;
  const charging = /charg|full/i.test(status ?? "");
  if (percentage < 20 && !charging) {
    return { status: "warn", detail: `${label} — baixa e não carregando` };
  }
  return { status: "pass", detail: label };
}

function skippedSshCheck(id: S9CheckId, label: string): S9Check {
  return {
    id,
    label,
    status: "info",
    detail: "SSH não configurado neste host (chave do monitor não encontrada).",
    latencyMs: 0,
  };
}

async function checkDrive(): Promise<CheckOutcome> {
  const { getDriveClient } = await import("../storage/drive");
  const { isDriveAuthError } = await import("../storage/drive-errors");
  try {
    const drive = await getDriveClient();
    const about = await drive.about.get({ fields: "user(emailAddress)" });
    const email = about.data.user?.emailAddress;
    return {
      status: "pass",
      detail: email ? `OAuth válido (${email}). Vídeos e PDFs podem ser entregues.` : "OAuth válido; vídeos e PDFs podem ser entregues.",
    };
  } catch (error) {
    if (isDriveAuthError(error)) {
      return {
        status: "fail",
        detail: "Conexão com o Google Drive expirada/revogada — reconecte em Admin → Integrações.",
      };
    }
    return {
      status: "warn",
      detail: `Falha ao consultar o Google Drive: ${error instanceof Error ? error.message.slice(0, 140) : "erro desconhecido"}`,
    };
  }
}

async function collectSnapshot(): Promise<S9MonitorSnapshot> {
  const started = Date.now();
  const canSsh = await sshKeyAvailable();

  const checks: S9Check[] = [];
  const [local, lan, tunnel] = await Promise.all([
    canSsh
      ? runCheck("ssh-local", "App no S9 (SSH · 127.0.0.1:3000)", checkSshLocal)
      : Promise.resolve(skippedSshCheck("ssh-local", "App no S9 (SSH · 127.0.0.1:3000)")),
    runCheck("lan", "App na LAN (192.168.0.5:3000)", checkLan),
    runCheck("tunnel", "Túnel Cloudflare (luminn.stream)", checkTunnel),
  ]);
  checks.push(local, lan, tunnel);
  checks.push(await runCheck("drive", "Google Drive (OAuth e leitura)", checkDrive));

  if (canSsh) {
    checks.push(await runCheck("cloudflared", "Processo cloudflared no S9", checkCloudflared));
    checks.push(await runCheck("tunnel-log", "Log do cloudflared", checkTunnelLog));
    checks.push(await runCheck("disk", "Disco do S9 (/data)", checkDisk));
    checks.push(await runCheck("battery", "Bateria do S9", checkBattery));
  } else {
    checks.push(skippedSshCheck("cloudflared", "Processo cloudflared no S9"));
    checks.push(skippedSshCheck("tunnel-log", "Log do cloudflared"));
    checks.push(skippedSshCheck("disk", "Disco do S9 (/data)"));
    checks.push(skippedSshCheck("battery", "Bateria do S9"));
  }

  const summary = {
    pass: checks.filter((check) => check.status === "pass").length,
    fail: checks.filter((check) => check.status === "fail").length,
    warn: checks.filter((check) => check.status === "warn").length,
  };
  const overall: S9MonitorSnapshot["overall"] = summary.fail > 0 ? "fail" : summary.warn > 0 ? "warn" : "ok";

  return {
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    host: SSH_HOST,
    tunnelUrl: TUNNEL_URL,
    overall,
    summary,
    checks,
  };
}

let cached: { at: number; snapshot: S9MonitorSnapshot } | null = null;
let running: Promise<S9MonitorSnapshot> | null = null;

/** Último snapshot em cache (TTL curto) ou uma nova coleta quando `force` é usado. */
export async function getS9MonitorSnapshot(options: { force?: boolean } = {}): Promise<S9MonitorSnapshot> {
  if (!options.force && cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.snapshot;
  }
  if (running) return running;

  running = collectSnapshot()
    .then((snapshot) => {
      cached = { at: Date.now(), snapshot };
      return snapshot;
    })
    .finally(() => {
      running = null;
    });

  return running;
}
