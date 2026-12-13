"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, CheckCircle2, CircleAlert, Cloud, Download, FileText, Link2, Play, PlugZap, QrCode as QrIcon, RefreshCw, Save, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { ApiRequestError, apiFetch, formatBytes } from "@/lib/client/api";
import { Alert, Badge, Button, Card, Input, SectionHeading, Select } from "./ui";

type SubjectOption = { id: string; name: string; modules: { id: string; name: string }[] };
type Topic = {
  id: string; name: string; link: string; topicId: string | null; groupTitle: string; topicTitle: string;
  status: string; errorMessage: string | null; autoImport: boolean; lastImportedAt: string | null;
  subject: { name: string }; module: { name: string };
};
type ImportItem = {
  id: string; sourceMessageId: number; fileName: string; status: string; error: string | null;
  attempts: number; sizeBytes: number | null;
};
type Job = {
  id: string; label: string; kind: string; status: string; phase: string; total: number; processed: number; failed: number;
  currentItem: string; error: string | null; cancelRequested: boolean; createdAt: string;
  topic: { name: string } | null; items: ImportItem[];
};

type TelegramState = { connected: boolean; user: { name: string } | null; apiIdConfigured: boolean; apiHashConfigured: boolean };
type QrState = {
  active: boolean;
  status: "idle" | "waiting" | "needPassword" | "done" | "error";
  qrUrl: string | null;
  qrDataUrl: string | null;
  expiresAt: number;
  error: string | null;
  retryAfter: number | null;
  user: { name: string } | null;
};
type DriveState = { connected: boolean; reason?: string; user?: { emailAddress?: string; displayName?: string }; quota?: { limit?: string; usage?: string; available?: string } };
type DriveConfig = { clientIdConfigured: boolean; clientSecretConfigured: boolean; redirectUri: string | null; folderId: string | null };

export function AdminIntegrations({ subjects, topics, jobs, notice }: { subjects: SubjectOption[]; topics: Topic[]; jobs: Job[]; notice: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<"telegram" | "drive" | "jobs">("telegram");
  const [message, setMessage] = useState(notice ? { text: notice, tone: notice.includes(" sucesso") ? "success" : "error" } as { text: string; tone: "success" | "error" } | null : null);
  const [busy, setBusy] = useState(false);
  const [telegram, setTelegram] = useState<TelegramState | null>(null);
  const [drive, setDrive] = useState<DriveState | null>(null);
  const [driveConfig, setDriveConfig] = useState<DriveConfig | null>(null);
  const [apiId, setApiId] = useState("");
  const [apiHash, setApiHash] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [twoFa, setTwoFa] = useState("");
  const [authStage, setAuthStage] = useState<"idle" | "code" | "password">("idle");
  const [codeCooldown, setCodeCooldown] = useState(0);
  const [qr, setQr] = useState<QrState | null>(null);
  const [qrPassword, setQrPassword] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [folderId, setFolderId] = useState("");
  const [driveFiles, setDriveFiles] = useState<{ id: string; name: string; size?: string | null }[]>([]);
  const [link, setLink] = useState("");
  const [topicName, setTopicName] = useState("");
  const [subjectId, setSubjectId] = useState(subjects[0]?.id ?? "");
  const [moduleId, setModuleId] = useState(subjects[0]?.modules[0]?.id ?? "");
  const [manualTopicId, setManualTopicId] = useState("");
  const [preview, setPreview] = useState<{ topicId: string | null; topicTitle: string; chatTitle: string; availableTopics: { id: string; title: string }[]; videos: { messageId: number; fileName: string; title: string; size: number | null }[]; needsManualSelection: boolean } | null>(null);

  async function run<T>(fn: () => Promise<T>, successText?: string): Promise<T | null> {
    setBusy(true);
    setMessage(null);
    try {
      const result = await fn();
      if (successText) setMessage({ text: successText, tone: "success" });
      return result;
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Falha na operação.", tone: "error" });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function refreshStatus() {
    const [tg, dr, dcfg, qrStatus] = await Promise.all([
      apiFetch<{ status: TelegramState; config: { apiIdConfigured: boolean; apiHashConfigured: boolean } }>("/api/admin/telegram/config").catch(() => null),
      apiFetch<{ status: DriveState; files: { id: string; name: string; size?: string | null }[] }>("/api/admin/drive/status").catch(() => null),
      apiFetch<{ config: DriveConfig }>("/api/admin/drive/config").catch(() => null),
      apiFetch<{ qr: QrState }>("/api/admin/telegram/auth", {
        method: "POST", body: JSON.stringify({ action: "qrStatus" }),
      }).catch(() => null),
    ]);
    if (tg) setTelegram({ ...tg.status, apiIdConfigured: tg.config.apiIdConfigured, apiHashConfigured: tg.config.apiHashConfigured });
    if (dr) { setDrive(dr.status); setDriveFiles(dr.files); }
    if (dcfg) {
      setDriveConfig(dcfg.config);
      // O formulário não pode começar vazio: salvar credenciais sem o ID da
      // pasta apagaria a pasta do Drive usada nas importações.
      if (dcfg.config.folderId) setFolderId((current) => current || dcfg.config.folderId || "");
    }
    if (qrStatus) setQr(qrStatus.qr);
  }

  useEffect(() => { void refreshStatus(); }, []);

  useEffect(() => {
    if (codeCooldown <= 0) return;
    const timer = window.setTimeout(() => setCodeCooldown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [codeCooldown]);

  async function sendCodeRequest(forceSms: boolean) {
    await run(async () => {
      try {
        const result = await apiFetch<{ stage: string; viaApp: boolean }>("/api/admin/telegram/auth", {
          method: "POST", body: JSON.stringify({ action: "start", phone, forceSms }),
        });
        setAuthStage("code");
        setCodeCooldown(120);
        setMessage({
          text: result.viaApp ? "Código enviado para o aplicativo Telegram." : "Código enviado.",
          tone: "success",
        });
      } catch (error) {
        if (error instanceof ApiRequestError) {
          const details = error.details as { retryAfter?: number } | undefined;
          if (details?.retryAfter) setCodeCooldown(details.retryAfter + 2);
        }
        throw error;
      }
    }, "");
  }

  async function startQrLogin() {
    await run(async () => {
      const result = await apiFetch<{ qr: QrState }>("/api/admin/telegram/auth", {
        method: "POST", body: JSON.stringify({ action: "qrStart" }),
      });
      setQr(result.qr);
      setQrPassword("");
    }, "");
  }

  async function cancelQrLogin() {
    await run(async () => {
      const result = await apiFetch<{ qr: QrState }>("/api/admin/telegram/auth", {
        method: "POST", body: JSON.stringify({ action: "qrCancel" }),
      });
      setQr(result.qr);
      setQrPassword("");
    }, "Login por QR cancelado.");
  }

  useEffect(() => {
    if (!qr?.active) return;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const result = await apiFetch<{ qr: QrState }>("/api/admin/telegram/auth", {
            method: "POST", body: JSON.stringify({ action: "qrStatus" }),
          });
          setQr(result.qr);
          if (result.qr.status === "done") {
            setAuthStage("idle");
            setCode("");
            setTwoFa("");
            await refreshStatus();
          }
        } catch {
          // Mantém o último estado conhecido se a rede falhar momentaneamente.
        }
      })();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [qr?.active]);

  const modules = subjects.find((s) => s.id === subjectId)?.modules ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {([
          ["telegram", "Telegram", PlugZap],
          ["drive", "Google Drive", Cloud],
          ["jobs", "Importações", Activity],
        ] as const).map(([key, label, Icon]) => (
          <button key={key} onClick={() => setTab(key)} className={`btn ${tab === key ? "btn-primary" : "btn-ghost"}`}>
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>
      {message && <Alert tone={message.tone}>{message.text}</Alert>}

      {tab === "telegram" && (
        <div className="grid gap-5 xl:grid-cols-2">
          <Card className="space-y-5 p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Conexão MTProto</h2>
              <Badge tone={telegram?.connected ? "green" : "amber"}>{telegram?.connected ? `Conectado: ${telegram.user?.name ?? "conta"}` : "Não conectado"}</Badge>
            </div>
            <p className="text-xs leading-relaxed text-ink-muted">
              Use uma conta Telegram que seja membro dos supergrupos privados. API ID e HASH são obtidos em my.telegram.org e ficam cifrados no servidor.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label className="label">API ID</label><Input value={apiId} onChange={(e) => setApiId(e.target.value)} placeholder="Somente números" /></div>
              <div><label className="label">API HASH</label><Input type="password" value={apiHash} onChange={(e) => setApiHash(e.target.value)} placeholder="••••••••" /></div>
            </div>
            <Button disabled={busy || !apiId || !apiHash} onClick={() => void run(async () => {
              await apiFetch("/api/admin/telegram/config", { method: "POST", body: JSON.stringify({ apiId, apiHash }) });
              setApiId(""); setApiHash(""); await refreshStatus();
            }, "Credenciais salvas com segurança.")}><Save className="h-4 w-4" /> Salvar credenciais</Button>
            <div className="border-t border-surface-border pt-5">
              <p className="mb-3 text-sm font-semibold">Autenticação da conta</p>
              {qr?.active ? (
                <div className="space-y-4">
                  {qr.status === "needPassword" ? (
                    <div className="space-y-3">
                      <p className="text-xs text-amber-300">A conta pediu a senha de verificação em duas etapas. Digite-a aqui para concluir o login por QR.</p>
                      <Input type="password" value={qrPassword} onChange={(e) => setQrPassword(e.target.value)} placeholder="Senha de duas etapas" />
                      <div className="flex flex-wrap gap-2">
                        <Button disabled={busy || !qrPassword} onClick={() => void run(async () => {
                          const result = await apiFetch<{ qr: QrState }>("/api/admin/telegram/auth", {
                            method: "POST", body: JSON.stringify({ action: "qrPassword", password: qrPassword }),
                          });
                          setQr(result.qr);
                          setQrPassword("");
                        }, "Senha enviada.")}>Confirmar senha</Button>
                        <Button variant="ghost" disabled={busy} onClick={() => void cancelQrLogin()}>Cancelar</Button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-xs leading-relaxed text-ink-muted">
                        Abra o Telegram no celular, vá em <strong>Configurações → Dispositivos → Conectar dispositivo</strong> e escaneie o QR Code abaixo. Ele é renovado automaticamente.
                      </p>
                      {qr.qrDataUrl && (
                        <div className="flex justify-center rounded-2xl border border-surface-border bg-white p-4">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={qr.qrDataUrl} alt="QR Code para conectar a conta Telegram" className="h-56 w-56" />
                        </div>
                      )}
                      {qr.expiresAt > 0 && (
                        <p className="text-center text-[11px] text-ink-faint">
                          Válido até {new Date(qr.expiresAt * 1000).toLocaleTimeString("pt-BR")}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <Button variant="ghost" disabled={busy} onClick={() => void cancelQrLogin()}>Cancelar QR</Button>
                      </div>
                    </div>
                  )}
                </div>
              ) : authStage !== "password" ? (
                <div className="space-y-3">
                  <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+55 11 99999-9999" />
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={busy || !phone || codeCooldown > 0} onClick={() => void sendCodeRequest(false)}>
                      {codeCooldown > 0 ? `Aguarde ${codeCooldown}s` : "Enviar código"}
                    </Button>
                    <Button variant="ghost" disabled={busy || telegram?.connected} onClick={() => void startQrLogin()}>
                      <QrIcon className="h-4 w-4" /> Entrar com QR Code
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Código recebido" className="max-w-48" />
                    <Button variant="ghost" disabled={busy || !code} onClick={() => void run(async () => {
                      const result = await apiFetch<{ stage: string }>("/api/admin/telegram/auth", { method: "POST", body: JSON.stringify({ action: "verify", code }) });
                      if (result.stage === "password") setAuthStage("password");
                      else { setAuthStage("idle"); setCode(""); await refreshStatus(); }
                    }, "Conta conectada.")}>Verificar código</Button>
                  </div>
                  <p className="text-[11px] text-ink-faint">O campo de código fica disponível mesmo após recarregar a página. Se o código não chegar, use a opção por QR Code.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-amber-300">Verificação em duas etapas necessária.</p>
                  <Input type="password" value={twoFa} onChange={(e) => setTwoFa(e.target.value)} placeholder="Senha de duas etapas" />
                  <Button disabled={!twoFa} onClick={() => void run(async () => {
                    await apiFetch("/api/admin/telegram/auth", { method: "POST", body: JSON.stringify({ action: "verify", password: twoFa }) });
                    setAuthStage("idle"); await refreshStatus();
                  }, "Conta conectada.")}>Confirmar senha</Button>
                </div>
              )}
              {qr && !qr.active && qr.status === "error" && qr.error && (
                <p className="mt-3 text-[11px] text-red-300">
                  {qr.error}{qr.retryAfter ? ` Tente novamente em ${qr.retryAfter}s.` : ""}
                </p>
              )}
              {qr && !qr.active && qr.status === "done" && (
                <p className="mt-3 text-[11px] text-emerald-300">Conta conectada por QR Code.</p>
              )}
            </div>
            {telegram?.connected && <Button variant="danger" disabled={busy} onClick={() => void run(async () => {
              await apiFetch("/api/admin/telegram/auth", { method: "POST", body: JSON.stringify({ action: "disconnect" }) });
              await refreshStatus();
            }, "Conta desconectada.")}><XCircle className="h-4 w-4" /> Desconectar conta</Button>}
          </Card>

          <Card className="space-y-5 p-6">
            <h2 className="font-display text-lg font-bold">Tópicos configurados</h2>
            <p className="text-xs text-ink-muted">Cada tópico aponta para um módulo. A importação usa MTProto para localizar vídeos e PDFs no tópico.</p>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || !topics.length}
              onClick={() => void run(async () => {
                let enfileirados = 0;
                let ignorados = 0;
                for (const topic of topics) {
                  const created = await apiFetch<{ job: { id: string } }>("/api/admin/telegram/jobs", {
                    method: "POST",
                    body: JSON.stringify({ topicId: topic.id, kind: "pdf" }),
                  }).catch(() => null);
                  if (created) enfileirados++;
                  else ignorados++;
                }
                setTab("jobs");
                router.refresh();
                setMessage({ text: `${enfileirados} módulos enfileirados para importar PDFs${ignorados ? ` · ${ignorados} ignorados (já em andamento)` : ""}.`, tone: "success" });
              })}
            ><FileText className="h-3.5 w-3.5" /> Importar PDFs de todos os módulos</Button>
            <div className="space-y-3">
              {topics.map((topic) => (
                <div key={topic.id} className="rounded-xl border border-surface-border p-3.5">
                  <div className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 truncate text-sm font-semibold">{topic.name}</span><Badge tone={topic.status === "verified" ? "green" : topic.status === "error" ? "red" : "neutral"}>{topic.status}</Badge></div>
                  <p className="mt-1 truncate text-[11px] text-ink-muted">{topic.subject.name} · {topic.module.name} · tópico {topic.topicId ?? "não identificado"}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" disabled={busy} onClick={() => void run(async () => {
                      await apiFetch("/api/admin/telegram/jobs", { method: "POST", body: JSON.stringify({ topicId: topic.id }) });
                      setTab("jobs"); router.refresh();
                    }, "Importação de vídeos enfileirada.")}><Download className="h-3.5 w-3.5" /> Importar vídeos</Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => {
                      await apiFetch("/api/admin/telegram/jobs", { method: "POST", body: JSON.stringify({ topicId: topic.id, forceRedownload: true }) });
                      setTab("jobs"); router.refresh();
                    }, "Reimportação forçada enfileirada.")}><RefreshCw className="h-3.5 w-3.5" /> Reforçar vídeos</Button>
                    <Button size="sm" disabled={busy} onClick={() => void run(async () => {
                      await apiFetch("/api/admin/telegram/jobs", { method: "POST", body: JSON.stringify({ topicId: topic.id, kind: "pdf" }) });
                      setTab("jobs"); router.refresh();
                    }, "Importação de PDFs enfileirada.")}><FileText className="h-3.5 w-3.5" /> Importar PDFs</Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => {
                      await apiFetch("/api/admin/telegram/jobs", { method: "POST", body: JSON.stringify({ topicId: topic.id, kind: "pdf", forceRedownload: true }) });
                      setTab("jobs"); router.refresh();
                    }, "Reimportação forçada de PDFs enfileirada.")}><RefreshCw className="h-3.5 w-3.5" /> Reforçar PDFs</Button>
                    <Button size="sm" variant="danger" disabled={busy} onClick={() => { if (confirm(`Remover configuração "${topic.name}"?`)) void run(async () => {
                      await apiFetch(`/api/admin/telegram/topics/${topic.id}`, { method: "DELETE" }); router.refresh();
                    }, "Tópico removido."); }}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                  {topic.errorMessage && <p className="mt-2 text-[11px] text-red-300">{topic.errorMessage}</p>}
                </div>
              ))}
              {!topics.length && <p className="py-6 text-center text-xs text-ink-muted">Nenhum tópico configurado.</p>}
            </div>
          </Card>

          <Card className="space-y-5 p-6 xl:col-span-2">
            <h2 className="font-display text-lg font-bold">Adicionar tópico</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div><label className="label">Nome do tópico</label><Input value={topicName} onChange={(e) => setTopicName(e.target.value)} placeholder="Ex.: Aulas de Mecânica" /></div>
              <div><label className="label">Link do tópico ou grupo</label><Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://t.me/c/1234567890/42" /></div>
              <div><label className="label">Matéria</label><Select value={subjectId} onChange={(e) => { setSubjectId(e.target.value); setModuleId(subjects.find((s) => s.id === e.target.value)?.modules[0]?.id ?? ""); }}>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></div>
              <div><label className="label">Módulo</label><Select value={moduleId} onChange={(e) => setModuleId(e.target.value)}>{modules.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></div>
              <div><label className="label">ID do tópico (manual, se necessário)</label><Input value={manualTopicId} onChange={(e) => setManualTopicId(e.target.value)} placeholder="Opcional" /></div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" disabled={busy || !link} onClick={() => void run(async () => {
                const result = await apiFetch<typeof preview>("/api/admin/telegram/topics/test", { method: "POST", body: JSON.stringify({ link, topicId: manualTopicId || null }) });
                setPreview(result);
              }, "Tópico testado.")}><Link2 className="h-4 w-4" /> Testar e listar vídeos</Button>
              <Button disabled={busy || !topicName || !link || !moduleId} onClick={() => void run(async () => {
                await apiFetch("/api/admin/telegram/topics", { method: "POST", body: JSON.stringify({
                  name: topicName, link, subjectId, moduleId, topicId: manualTopicId || null, autoImport: false,
                }) });
                setTopicName(""); setLink(""); setManualTopicId(""); setPreview(null); router.refresh();
              }, "Tópico salvo.")}><Save className="h-4 w-4" /> Salvar tópico</Button>
            </div>
            {preview && (
              <div className="rounded-xl border border-surface-border bg-canvas/50 p-4 text-sm">
                <p className="font-semibold">{preview.topicTitle || preview.chatTitle || "Grupo identificado"}</p>
                <p className="mt-1 text-xs text-ink-muted">ID do tópico: {preview.topicId ?? "não identificado"} · {preview.videos.length} vídeos encontrados</p>
                {preview.needsManualSelection && (
                  <div className="mt-3"><p className="mb-2 text-xs text-amber-300">Selecione manualmente:</p><div className="flex flex-wrap gap-2">{preview.availableTopics.map((t) => <button key={t.id} onClick={() => setManualTopicId(t.id)} className="btn-ghost text-xs">{t.title} (#{t.id})</button>)}</div></div>
                )}
                <div className="mt-3 max-h-52 space-y-1.5 overflow-y-auto">
                  {preview.videos.map((video) => <div key={video.messageId} className="flex gap-3 rounded-lg bg-white/[0.03] px-3 py-2 text-xs"><span className="text-ink-faint">#{video.messageId}</span><span className="min-w-0 flex-1 truncate">{video.title}</span><span className="text-ink-faint">{formatBytes(video.size)}</span></div>)}
                  {!preview.videos.length && <p className="py-3 text-center text-xs text-ink-muted">Nenhum vídeo encontrado neste tópico.</p>}
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "drive" && (
        <div className="grid gap-5 xl:grid-cols-2">
          <Card className="space-y-5 p-6">
            <div className="flex items-center justify-between"><h2 className="font-display text-lg font-bold">OAuth 2.0</h2><Badge tone={drive?.connected ? "green" : "amber"}>{drive?.connected ? "Conectado" : "Não conectado"}</Badge></div>
            <p className="text-xs text-ink-muted">Crie credenciais do tipo “Aplicativo para desktop” no Google Cloud, habilite a Drive API e informe Client ID/Secret.</p>
            {drive && !drive.connected && drive.reason && (
              <p className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-200">{drive.reason}</p>
            )}
            {driveConfig?.redirectUri && (
              <div className="space-y-1">
                <p className="text-[11px] text-ink-muted">
                  URI de redirecionamento usada: <code className="rounded bg-white/[0.04] px-1.5 py-0.5 text-ink">{driveConfig.redirectUri}</code>
                </p>
                <p className="text-[11px] text-ink-faint">Se o Google acusar <code>redirect_uri_mismatch</code>, cadastre essa URI nas URIs autorizadas do cliente OAuth.</p>
              </div>
            )}
            <div><label className="label">Client ID</label><Input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="xxx.apps.googleusercontent.com" /></div>
            <div><label className="label">Client Secret</label><Input type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} /></div>
            <div><label className="label">ID da pasta (opcional)</label><Input value={folderId} onChange={(e) => setFolderId(e.target.value)} placeholder="Pasta onde os vídeos serão salvos" /></div>
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" disabled={busy || !clientId || !clientSecret} onClick={() => void run(async () => {
                await apiFetch("/api/admin/drive/config", { method: "POST", body: JSON.stringify({ clientId, clientSecret, folderId }) });
                setClientId(""); setClientSecret(""); await refreshStatus();
              }, "Configuração salva.")}><Save className="h-4 w-4" /> Salvar</Button>
              <Button
                disabled={busy || ((!clientId || !clientSecret) && !(driveConfig?.clientIdConfigured && driveConfig?.clientSecretConfigured))}
                onClick={() => void run(async () => {
                  if (clientId && clientSecret) {
                    await apiFetch("/api/admin/drive/config", {
                      method: "POST", body: JSON.stringify({ clientId, clientSecret, folderId }),
                    });
                    setClientId(""); setClientSecret(""); await refreshStatus();
                  }
                  const result = await apiFetch<{ url: string }>("/api/admin/drive/connect");
                  window.location.href = result.url;
                }, "Abrindo autorização…")}
              ><Cloud className="h-4 w-4" /> Conectar conta Google</Button>
            </div>
            {!driveConfig?.clientIdConfigured && <p className="text-[11px] text-amber-300">Salve o Client ID e o Client Secret antes de conectar. O botão “Conectar conta Google” também salva automaticamente se os campos estiverem preenchidos.</p>}
            {drive?.connected && drive.user && (
              <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-xs">
                <p className="font-semibold text-emerald-200">{drive.user.displayName ?? "Conta Google"}</p>
                <p className="mt-1 text-ink-muted">{drive.user.emailAddress}</p>
                {drive.quota?.available && <p className="mt-2">Disponível: {formatBytes(Number(drive.quota.available))} de {formatBytes(Number(drive.quota.limit ?? 0))}</p>}
              </div>
            )}
          </Card>

          <Card className="space-y-5 p-6">
            <h2 className="font-display text-lg font-bold">Arquivos e streaming</h2>
            <p className="text-xs text-ink-muted">O player usa /api/stream/[id] com HTTP Range. A verificação abaixo confirma se o Drive responde 206; se não responder, o backend ativa cache local.</p>
            <Button variant="ghost" disabled={busy || !driveFiles.length} onClick={() => void run(async () => {
              const result = await apiFetch<{ message: string }>("/api/admin/drive/verify-range", { method: "POST", body: JSON.stringify({ fileId: driveFiles[0]!.id }) });
              setMessage({ text: result.message, tone: "success" });
            }, "")}><ShieldCheck className="h-4 w-4" /> Verificar suporte a Range</Button>
            <div className="max-h-96 space-y-1.5 overflow-y-auto">
              {driveFiles.map((file) => <div key={file.id} className="flex gap-3 rounded-lg border border-surface-border px-3 py-2 text-xs"><span className="min-w-0 flex-1 truncate">{file.name}</span><span className="text-ink-faint">{formatBytes(file.size ? Number(file.size) : null)}</span></div>)}
              {!driveFiles.length && <p className="py-8 text-center text-xs text-ink-muted">Nenhum vídeo listado no Drive.</p>}
            </div>
          </Card>
        </div>
      )}

      {tab === "jobs" && (
        <div className="space-y-4">
          <SectionHeading eyebrow="Fila de processamento" title="Importações" description="Progresso individual, falhas e retentativas de tarefas." />
          {jobs.map((job) => {
            const percent = job.total ? Math.round((job.processed / job.total) * 100) : 0;
            return (
              <Card key={job.id} className="p-5">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/5 text-ink-muted">{job.kind === "pdf" ? <FileText className="h-4 w-4" /> : <Download className="h-4 w-4" />}</span>
                  <span className="min-w-0 flex-1"><span className="flex items-center gap-2"><span className="block truncate font-semibold">{job.label}</span><Badge tone={job.kind === "pdf" ? "aqua" : "neutral"}>{job.kind === "pdf" ? "PDF" : "Vídeo"}</Badge></span><span className="text-xs text-ink-muted">{job.topic?.name ?? "—"} · {new Date(job.createdAt).toLocaleString("pt-BR")} · {job.phase}</span></span>
                  <Badge tone={job.status === "completed" ? "green" : job.status === "failed" ? "red" : job.status === "running" ? "aqua" : "neutral"}>{job.status}</Badge>
                  {["failed", "cancelled", "completed"].includes(job.status) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => {
                    await apiFetch("/api/admin/telegram/jobs", { method: "POST", body: JSON.stringify({ action: "retry", jobId: job.id }) });
                    router.refresh();
                  }, "Tarefa enfileirada novamente.")}><RefreshCw className="h-3.5 w-3.5" /> Repetir</Button>}
                  {["queued", "running"].includes(job.status) && !job.cancelRequested && <Button size="sm" variant="danger" disabled={busy} onClick={() => void run(async () => {
                    await apiFetch("/api/admin/telegram/jobs", { method: "POST", body: JSON.stringify({ action: "cancel", jobId: job.id }) });
                    router.refresh();
                  }, "Cancelamento solicitado.")}><XCircle className="h-3.5 w-3.5" /> Cancelar</Button>}
                </div>
                <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-brand-gradient transition-all" style={{ width: `${percent}%` }} /></div>
                <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-ink-muted"><span>{job.processed}/{job.total} processados</span><span className={job.failed ? "text-red-300" : ""}>{job.failed} falhas</span>{job.currentItem && <span className="truncate">Atual: {job.currentItem}</span>}</div>
                {job.error && <p className="mt-2 text-xs text-red-300">{job.error}</p>}
                {job.items.length > 0 && (
                  <details className="mt-4 border-t border-surface-border pt-3">
                    <summary className="cursor-pointer text-xs font-semibold text-brand-300">Ver {job.items.length} arquivos</summary>
                    <div className="mt-3 max-h-64 space-y-1 overflow-y-auto">
                      {job.items.map((item) => (
                        <div key={item.id} className="flex items-center gap-3 rounded-lg bg-white/[0.03] px-3 py-2 text-xs">
                          {item.status === "done" ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" /> : item.status === "failed" ? <CircleAlert className="h-3.5 w-3.5 text-red-300" /> : <Play className="h-3.5 w-3.5 text-ink-faint" />}
                          <span className="min-w-0 flex-1 truncate">{item.fileName}</span>
                          <span className="text-ink-faint">{formatBytes(item.sizeBytes)}</span>
                          <Badge tone={item.status === "done" ? "green" : item.status === "failed" ? "red" : "neutral"}>{item.status}</Badge>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </Card>
            );
          })}
          {!jobs.length && <p className="py-12 text-center text-sm text-ink-muted">Nenhuma importação executada.</p>}
        </div>
      )}
    </div>
  );
}
