/** Tipos compartilhados entre o coletor (servidor) e a UI do monitor do S9. */

export type S9CheckStatus = "pass" | "fail" | "warn" | "info";

export type S9CheckId =
  | "ssh-local"
  | "lan"
  | "tunnel"
  | "drive"
  | "cloudflared"
  | "tunnel-log"
  | "disk"
  | "battery";

export type S9Check = {
  id: S9CheckId;
  label: string;
  status: S9CheckStatus;
  detail: string;
  latencyMs: number;
};

export type S9MonitorSnapshot = {
  checkedAt: string;
  durationMs: number;
  host: string;
  tunnelUrl: string;
  overall: "ok" | "warn" | "fail";
  summary: { pass: number; fail: number; warn: number };
  checks: S9Check[];
};
