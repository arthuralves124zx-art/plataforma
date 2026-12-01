import { Api, TelegramClient } from "teleproto";
import { computeCheck } from "teleproto/Password";
import { StringSession } from "teleproto/sessions";
import QRCode from "qrcode";
import { prisma } from "../db";
import { decrypt, encrypt } from "../crypto";
import { env } from "../env";
import { ApiError } from "../http";
import { logger } from "../logger";

type PendingAuth = { phone: string; phoneCodeHash: string; stage: "code" | "password" };

export type QrAuthStatus = {
  active: boolean;
  status: "idle" | "waiting" | "needPassword" | "done" | "error";
  qrUrl: string | null;
  qrDataUrl: string | null;
  expiresAt: number;
  error: string | null;
  retryAfter: number | null;
  user: { id: string; name: string } | null;
};

type QrAuthState = QrAuthStatus & {
  status: Exclude<QrAuthStatus["status"], "idle">;
  qrUrl: string;
  controller: AbortController;
  client: TelegramClient;
  ready: Promise<void>;
  resolveReady: () => void;
  rejectReady: (error: unknown) => void;
  passwordResolve?: (password: string) => void;
  passwordReject?: (error: Error) => void;
};

const globalForTg = globalThis as unknown as {
  tgClient?: TelegramClient;
  tgAuthPending?: PendingAuth;
  tgAuthBusy?: boolean;
  tgQr?: QrAuthState | null;
  tgQrBusy?: boolean;
};

/** Telegram aceita o número em formato internacional; normaliza antes de enviar. */
export function normalizeTelegramPhone(phone: string): string {
  const cleaned = phone.trim().replace(/[^\d+]/g, "");
  if (!cleaned) return "";
  return cleaned.startsWith("+") ? cleaned : `+${cleaned}`;
}

/**
 * Next.js agrupa cada route handler em um bundle com sua própria cópia do
 * teleproto; objetos vindos do cliente global podem não passar em `instanceof`
 * da classe deste bundle. Comparar por `className` evita descartar mensagens.
 */
function isApi(value: unknown, className: string): boolean {
  return Boolean(value && typeof value === "object" && (value as { className?: string }).className === className);
}

function rpcError(error: unknown): string {
  if (error instanceof Error) {
    const withCode = error as Error & { errorMessage?: string };
    return withCode.errorMessage || error.message;
  }
  return String(error ?? "");
}

function floodWaitSeconds(reason: string): number | null {
  const match = reason.match(/FLOOD_WAIT_(\d+)/i);
  if (!match?.[1]) return null;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} expirou após ${ms / 1000}s.`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function qrLoginUrl(token: Uint8Array): string {
  return `tg://login?token=${Buffer.from(token).toString("base64url")}`;
}

function rejectQrReady(state: QrAuthState, error: unknown) {
  try {
    state.rejectReady(error);
  } catch {
    // A promessa pode já ter sido resolvida; nada a fazer.
  }
}

function normalizeUser(user: unknown) {
  const value = user as { id?: unknown; firstName?: string };
  return {
    id: String(value.id ?? ""),
    name: value.firstName ?? "",
  };
}

/** Envio de código com opção explícita de não usar a sessão do aplicativo. */
async function requestLoginCode(client: TelegramClient, apiId: number, apiHash: string, phone: string, forceSms: boolean) {
  if (!forceSms) {
    const sent = await client.sendCode({ apiId, apiHash }, phone);
    return { phoneCodeHash: String(sent.phoneCodeHash), isCodeViaApp: Boolean(sent.isCodeViaApp) };
  }
  const result = await client.invoke(new Api.auth.SendCode({
    phoneNumber: phone,
    apiId,
    apiHash,
    settings: new Api.CodeSettings({ allowAppHash: false }),
  }));
  if (isApi(result, "auth.SentCodeSuccess")) {
    throw new Error("A conta foi autenticada durante o envio do código.");
  }
  const sent = result as Api.auth.SentCode;
  return {
    phoneCodeHash: String(sent.phoneCodeHash),
    isCodeViaApp: isApi(sent.type, "auth.SentCodeTypeApp"),
  };
}

/** Reutiliza a conexão do fluxo de login em vez de abrir vários clientes. */
async function authClient(): Promise<TelegramClient> {
  const existing = globalForTg.tgClient;
  if (existing && !existing.disconnected) return existing;
  const client = await makeTelegramClient();
  await withTimeout(client.connect(), 30000, "Conexão com o Telegram");
  globalForTg.tgClient = client;
  return client;
}

/** Documento do Telegram (vídeo, PDF, etc.). Títulos vêm da primeira linha da legenda. */
export type TelegramDocument = {
  messageId: number;
  fileName: string;
  title: string;
  size: number | null;
  duration: number | null;
  mimeType: string;
  date: Date;
  caption: string;
};

export type TelegramVideo = TelegramDocument;

export type TopicResolution = {
  chatId: string;
  chatTitle: string;
  topicId: string | null;
  topicTitle: string;
  availableTopics: { id: string; title: string }[];
  isForum: boolean;
};

async function credential(key: string): Promise<string | null> {
  const row = await prisma.credential.findUnique({ where: { provider_key: { provider: "telegram", key } } });
  if (!row) return null;
  try {
    return decrypt(row.value);
  } catch {
    return null;
  }
}

export async function saveTelegramConfig(apiId: string, apiHash: string) {
  await prisma.credential.upsert({
    where: { provider_key: { provider: "telegram", key: "api_id" } },
    create: { provider: "telegram", key: "api_id", value: encrypt(apiId) },
    update: { value: encrypt(apiId) },
  });
  await prisma.credential.upsert({
    where: { provider_key: { provider: "telegram", key: "api_hash" } },
    create: { provider: "telegram", key: "api_hash", value: encrypt(apiHash) },
    update: { value: encrypt(apiHash) },
  });
}

export async function telegramConfigStatus() {
  const apiId = (await credential("api_id")) || env.TELEGRAM_API_ID || null;
  const apiHash = (await credential("api_hash")) || env.TELEGRAM_API_HASH || null;
  return { apiIdConfigured: Boolean(apiId), apiHashConfigured: Boolean(apiHash), sessionConfigured: Boolean(await sessionString()) };
}

async function sessionString(): Promise<string | null> {
  return (await credential("session")) || env.TELEGRAM_SESSION || null;
}

async function credentials(): Promise<{ apiId: number; apiHash: string }> {
  const apiIdRaw = (await credential("api_id")) || env.TELEGRAM_API_ID;
  const apiHash = (await credential("api_hash")) || env.TELEGRAM_API_HASH;
  if (!apiIdRaw || !apiHash) {
    throw new ApiError(400, "Configure o Telegram API ID e API HASH antes de conectar.");
  }
  const apiId = Number(apiIdRaw);
  if (!Number.isInteger(apiId) || apiId <= 0) throw new ApiError(400, "Telegram API ID inválido.");
  return { apiId, apiHash };
}

export async function makeTelegramClient(session?: string): Promise<TelegramClient> {
  const { apiId, apiHash } = await credentials();
  return new TelegramClient(new StringSession(session ?? ""), apiId, apiHash, {
    connectionRetries: 5,
    timeout: 30,
    maxConcurrentDownloads: 4,
    downloadPool: {
      partSize: 1024 * 1024,
      download: {
        sessions: 4,
        inFlight: 4,
        partSize: 1024 * 1024,
      },
    },
  });
}

/** Cliente autorizado singleton, criado somente no servidor. */
export async function getTelegramClient(forceNew = false): Promise<TelegramClient> {
  if (globalForTg.tgClient && !forceNew) return globalForTg.tgClient;
  const session = await sessionString();
  if (!session) throw new ApiError(409, "Conta Telegram não conectada. Faça o login no painel.");
  const client = await makeTelegramClient(session);
  await client.connect();
  if (client.disconnected) throw new ApiError(409, "Não foi possível conectar ao Telegram.");
  globalForTg.tgClient = client;
  return client;
}

export async function telegramStatus() {
  const config = await telegramConfigStatus();
  if (!config.sessionConfigured) return { ...config, connected: false, user: null };
  try {
    const client = await getTelegramClient();
    const me = await client.getMe();
    return {
      ...config,
      connected: true,
      user: normalizeUser(me),
    };
  } catch (error) {
    logger.warn("Falha ao verificar conta Telegram", error);
    return { ...config, connected: false, user: null, reason: error instanceof Error ? error.message.slice(0, 160) : undefined };
  }
}

export async function startTelegramLogin(phoneInput: string, forceSms = false) {
  if (globalForTg.tgAuthBusy) throw new ApiError(409, "Já existe uma autenticação Telegram em andamento.");
  globalForTg.tgAuthBusy = true;
  try {
    const client = await authClient();
    const { apiId, apiHash } = await credentials();
    const phone = normalizeTelegramPhone(phoneInput);
    if (!phone) throw new ApiError(400, "Informe um número de telefone válido.");
    const sent = await withTimeout(requestLoginCode(client, apiId, apiHash, phone, forceSms), 30000, "Envio do código");
    const pending: PendingAuth = { phone, phoneCodeHash: sent.phoneCodeHash, stage: "code" };
    await savePending(pending);
    globalForTg.tgClient = client;
    return { stage: "code", viaApp: sent.isCodeViaApp };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const reason = rpcError(error);
    const wait = floodWaitSeconds(reason);
    if (wait) {
      throw new ApiError(429, `O Telegram exige aguardar ${wait} segundos antes de reenviar o código.`, { retryAfter: wait });
    }
    throw new ApiError(400, `Falha ao enviar código: ${reason.slice(0, 160) || "erro"}`);
  } finally {
    globalForTg.tgAuthBusy = false;
  }
}

async function pendingAuth(): Promise<PendingAuth> {
  if (globalForTg.tgAuthPending) {
    return { ...globalForTg.tgAuthPending, phone: normalizeTelegramPhone(globalForTg.tgAuthPending.phone) };
  }
  const raw = await credential("auth_pending");
  if (!raw) throw new ApiError(409, "Inicie o login com o número de telefone.");
  const parsed = JSON.parse(raw) as PendingAuth;
  return { ...parsed, phone: normalizeTelegramPhone(parsed.phone) };
}

function savePending(pending: PendingAuth) {
  globalForTg.tgAuthPending = pending;
  return prisma.credential.upsert({
    where: { provider_key: { provider: "telegram", key: "auth_pending" } },
    create: { provider: "telegram", key: "auth_pending", value: encrypt(JSON.stringify(pending)) },
    update: { value: encrypt(JSON.stringify(pending)) },
  });
}

async function saveTelegramSession(client: TelegramClient, user: unknown) {
  const session = client.session.save() as unknown as string;
  await prisma.credential.upsert({
    where: { provider_key: { provider: "telegram", key: "session" } },
    create: { provider: "telegram", key: "session", value: encrypt(session) },
    update: { value: encrypt(session) },
  });
  await prisma.credential.deleteMany({ where: { provider: "telegram", key: "auth_pending" } });
  globalForTg.tgAuthPending = undefined;
  globalForTg.tgClient = client;
  return normalizeUser(user);
}

export async function verifyTelegramLogin(input: { code?: string; password?: string }) {
  if (globalForTg.tgAuthBusy) throw new ApiError(409, "Já existe uma verificação Telegram em andamento.");
  globalForTg.tgAuthBusy = true;
  try {
    const client = await authClient();
    const pending = await pendingAuth();
    let user: unknown;

    if (pending.stage === "code") {
      if (!input.code) throw new ApiError(400, "Informe o código recebido.");
      try {
        // Chamada direta: signInUser() reenvia outro código e invalidaria o recebido.
        const authorization = await withTimeout(
          client.invoke(new Api.auth.SignIn({
            phoneNumber: pending.phone,
            phoneCode: input.code.trim(),
            phoneCodeHash: pending.phoneCodeHash,
          })),
          30000,
          "Verificação do código",
        );
        user = (authorization as { user?: unknown }).user;
        if (!user) throw new Error("Esta conta precisa ser cadastrada no Telegram antes do login.");
      } catch (error) {
        if (error instanceof ApiError) throw error;
        const reason = rpcError(error);
        if (/SESSION_PASSWORD_NEEDED/i.test(reason)) {
          await savePending({ ...pending, stage: "password" });
          return { stage: "password" };
        }
        const wait = floodWaitSeconds(reason);
        if (wait) throw new ApiError(429, `O Telegram exige aguardar ${wait} segundos antes de tentar novamente.`, { retryAfter: wait });
        throw new ApiError(400, `Código inválido ou expirado. Solicite um novo código. (${reason.slice(0, 120)})`);
      }
    } else {
      if (!input.password) throw new ApiError(400, "Informe a senha de verificação em duas etapas.");
      try {
        const passwordRequest = await withTimeout(
          client.invoke(new Api.account.GetPassword()),
          30000,
          "Consulta de verificação em duas etapas",
        );
        const check = await computeCheck(passwordRequest, input.password);
        const result = await withTimeout(
          client.invoke(new Api.auth.CheckPassword({ password: check })),
          30000,
          "Verificação em duas etapas",
        );
        user = (result as { user?: unknown }).user;
        if (!user) throw new Error("Não foi possível concluir a verificação em duas etapas.");
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(400, `Senha de duas etapas incorreta. (${rpcError(error).slice(0, 120)})`);
      }
    }

    await saveTelegramSession(client, user);
    return { stage: "done", user: normalizeUser(user) };
  } finally {
    globalForTg.tgAuthBusy = false;
  }
}

function waitForQrPassword(state: QrAuthState): Promise<string> {
  state.status = "needPassword";
  return new Promise<string>((resolve, reject) => {
    state.passwordResolve = resolve;
    state.passwordReject = reject;
  });
}

export function telegramQrStatus(): QrAuthStatus {
  const state = globalForTg.tgQr;
  if (!state) {
    return {
      active: false,
      status: "idle",
      qrUrl: null,
      qrDataUrl: null,
      expiresAt: 0,
      error: null,
      retryAfter: null,
      user: null,
    };
  }
  return {
    active: state.status === "waiting" || state.status === "needPassword",
    status: state.status,
    qrUrl: state.qrUrl || null,
    qrDataUrl: state.qrDataUrl,
    expiresAt: state.expiresAt,
    error: state.error,
    retryAfter: state.retryAfter,
    user: state.user,
  };
}

async function runTelegramQrLogin(
  state: QrAuthState,
  apiId: number,
  apiHash: string,
  timeout: ReturnType<typeof setTimeout>,
) {
  try {
    const user = await state.client.signInUserWithQrCode({ apiId, apiHash }, {
      qrCode: async ({ token, expires }) => {
        const url = qrLoginUrl(token);
        state.qrUrl = url;
        state.expiresAt = Math.floor(Date.now() / 1000) + expires;
        state.qrDataUrl = await QRCode.toDataURL(url, {
          width: 256,
          margin: 1,
          errorCorrectionLevel: "M",
          color: { dark: "#0b0b12", light: "#ffffff" },
        });
        state.status = "waiting";
        state.retryAfter = null;
        state.resolveReady();
      },
      password: async () => waitForQrPassword(state),
      onError: async (error) => {
        const reason = rpcError(error);
        logger.warn("Falha no login Telegram por QR", error);
        state.error = reason;
        state.retryAfter = floodWaitSeconds(reason);
        state.status = "error";
        rejectQrReady(state, error);
        return true;
      },
      abortSignal: state.controller.signal,
    });

    state.user = await saveTelegramSession(state.client, user);
    state.status = "done";
    state.error = null;
    state.retryAfter = null;
    state.qrUrl = "";
    state.qrDataUrl = null;
    state.resolveReady();
  } catch (error) {
    const reason = rpcError(error);
    state.status = "error";
    state.error = state.controller.signal.aborted ? "Login por QR cancelado." : reason.slice(0, 200);
    state.retryAfter = floodWaitSeconds(reason);
    state.qrUrl = "";
    state.qrDataUrl = null;
    state.passwordReject?.(new Error(state.error ?? "Login por QR encerrado."));
    rejectQrReady(state, error);
  } finally {
    clearTimeout(timeout);
    globalForTg.tgQrBusy = false;
  }
}

export async function startTelegramQrLogin() {
  if (globalForTg.tgQrBusy) throw new ApiError(409, "Já existe um login por QR em andamento.");
  if (globalForTg.tgAuthBusy) throw new ApiError(409, "Já existe uma autenticação Telegram em andamento.");

  const client = await authClient();
  const { apiId, apiHash } = await credentials();
  if (globalForTg.tgQrBusy) throw new ApiError(409, "Já existe um login por QR em andamento.");
  globalForTg.tgQrBusy = true;

  const controller = new AbortController();
  let resolveReady!: () => void;
  let rejectReady!: (error: unknown) => void;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  const state: QrAuthState = {
    active: true,
    status: "waiting",
    qrUrl: "",
    qrDataUrl: null,
    expiresAt: 0,
    error: null,
    retryAfter: null,
    user: null,
    controller,
    client,
    ready,
    resolveReady,
    rejectReady,
  };
  globalForTg.tgQr = state;

  const timeout = setTimeout(() => controller.abort(), 5 * 60_000);
  void runTelegramQrLogin(state, apiId, apiHash, timeout);

  try {
    await withTimeout(ready, 30000, "Geração do QR Code");
  } catch (error) {
    controller.abort();
    state.status = "error";
    state.error = rpcError(error).slice(0, 200);
    if (error instanceof ApiError) throw error;
    const reason = rpcError(error);
    const wait = floodWaitSeconds(reason);
    if (wait) {
      throw new ApiError(429, `O Telegram exige aguardar ${wait} segundos antes de gerar o QR Code.`, { retryAfter: wait });
    }
    throw new ApiError(400, `Falha ao gerar QR Code: ${reason.slice(0, 160) || "erro"}`);
  }
  return telegramQrStatus();
}

export function submitTelegramQrPassword(password: string) {
  const state = globalForTg.tgQr;
  if (!state || state.status !== "needPassword" || !state.passwordResolve) {
    throw new ApiError(409, "Não há verificação em duas etapas pendente no login por QR.");
  }
  const resolve = state.passwordResolve;
  state.passwordResolve = undefined;
  state.passwordReject = undefined;
  state.status = "waiting";
  resolve(password);
  return telegramQrStatus();
}

export function cancelTelegramQrLogin() {
  const state = globalForTg.tgQr;
  if (state && (state.status === "waiting" || state.status === "needPassword")) {
    state.controller.abort();
    state.passwordReject?.(new Error("Login por QR cancelado."));
    state.status = "error";
    state.error = "Login por QR cancelado.";
    state.qrUrl = "";
    state.qrDataUrl = null;
  }
  globalForTg.tgQrBusy = false;
  return telegramQrStatus();
}

/** Aceita links t.me/c/<id>/<topico>, t.me/<grupo>/<mensagem>, convites e links de tópico copiados. */
export function parseTelegramLink(link: string): { chatRef: string | number; messageOrTopicId: number | null; isForumPath: boolean } {
  let url: URL;
  try {
    url = new URL(link.trim().replace(/^tg:\/\//, "https://t.me/"));
  } catch {
    throw new ApiError(400, "Link do Telegram inválido.");
  }
  if (!/(^|\.)t\.me$/.test(url.hostname)) throw new ApiError(400, "O link deve ser do domínio t.me.");
  const parts = url.pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
  if (!parts.length) throw new ApiError(400, "Link sem identificador de grupo.");
  const first = parts[0]!;
  if (first === "c" && parts[1]) {
    const raw = parts[1];
    const numeric = raw.startsWith("-100") ? Number(raw) : Number(`-100${raw}`);
    if (!Number.isFinite(numeric)) throw new ApiError(400, "ID de grupo inválido.");
    const idPart = parts.find((p, i) => i >= 2 && /^\d+$/.test(p));
    return { chatRef: numeric, messageOrTopicId: idPart ? Number(idPart) : null, isForumPath: Boolean(idPart) };
  }
  if (first.startsWith("+")) return { chatRef: link.trim(), messageOrTopicId: null, isForumPath: false };
  const numericId = /^\d+$/.test(first) ? Number(first) : first;
  const second = parts.find((p, i) => i >= 1 && /^\d+$/.test(p));
  return { chatRef: numericId, messageOrTopicId: second ? Number(second) : null, isForumPath: false };
}

function topicFromMessage(message: Api.Message): number | null {
  const reply = message.replyTo as unknown as {
    topicId?: number;
    replyToPeerId?: { topicId?: number };
  } | undefined;
  if (!reply) return null;
  return reply.topicId ?? reply.replyToPeerId?.topicId ?? null;
}

export async function resolveTopic(link: string, manualTopicId?: number | null): Promise<TopicResolution> {
  const client = await getTelegramClient();
  const parsed = parseTelegramLink(link);
  const entity = await client.getEntity(parsed.chatRef as never).catch((error) => {
    throw new ApiError(400, `Grupo inacessível: ${error instanceof Error ? error.message.slice(0, 140) : "erro"}. Verifique se a conta é membro.`);
  });

  const entityValue = entity as unknown as { forum?: boolean };
  const isForum = Boolean(entityValue.forum);
  const availableTopics: { id: string; title: string }[] = [];
  try {
    const topics = await client.getForumTopics(entity as never, { limit: 200 });
    for (const topic of topics.topics) {
      if (isApi(topic, "ForumTopic")) {
        const value = topic as unknown as { id?: unknown; title?: string };
        availableTopics.push({ id: String(value.id ?? ""), title: value.title ?? "" });
      }
    }
  } catch (error) {
    logger.warn("Falha ao listar tópicos do grupo; seguindo com mensagens normais", error);
  }

  let topicId = manualTopicId ?? null;
  let topicTitle = "";

  if (!topicId && parsed.messageOrTopicId) {
    if (parsed.isForumPath && (!availableTopics.length || availableTopics.some((t) => t.id === String(parsed.messageOrTopicId)))) {
      topicId = parsed.messageOrTopicId;
    } else {
      const messages = await client.getMessages(entity as never, { ids: parsed.messageOrTopicId });
      const message = messages?.[0];
      if (isApi(message, "Message")) {
        topicId = topicFromMessage(message as Api.Message);
        topicTitle = String((message as unknown as { message?: string }).message ?? "").slice(0, 120);
      }
    }
  }
  if (topicId) topicTitle = availableTopics.find((t) => t.id === String(topicId))?.title ?? topicTitle;

  return {
    chatId: String((entity as unknown as { id?: number }).id ?? parsed.chatRef),
    chatTitle: String((entity as unknown as { title?: string; firstName?: string }).title ?? (entity as unknown as { firstName?: string }).firstName ?? ""),
    topicId: topicId ? String(topicId) : null,
    topicTitle,
    availableTopics,
    isForum,
  };
}

function documentFromMessage(message: Api.Message, mimePrefix: string): TelegramDocument | null {
  const media = message.media;
  if (!isApi(media, "MessageMediaDocument")) return null;
  const document = (media as Api.MessageMediaDocument).document;
  if (!isApi(document, "Document")) return null;
  const doc = document as Api.Document;
  const mime = (doc as unknown as { mimeType?: string }).mimeType || "";
  if (!mime.startsWith(mimePrefix)) return null;

  const filenameAttr = doc.attributes.find((a) => isApi(a, "DocumentAttributeFilename")) as Api.DocumentAttributeFilename | undefined;
  const videoAttr = doc.attributes.find((a) => isApi(a, "DocumentAttributeVideo")) as Api.DocumentAttributeVideo | undefined;
  const extension = mime.split("/")[1]?.split(".").pop() || "";
  const fileName = filenameAttr?.fileName ?? `document_${message.id}${extension ? `.${extension}` : ""}`;
  const caption = String((message as unknown as { message?: string }).message ?? "");
  return {
    messageId: message.id,
    fileName,
    title: caption.split("\n")[0]?.trim() || fileName.replace(/\.[^.]+$/, ""),
    size: doc.size ? Number(doc.size) : null,
    duration: videoAttr?.duration ?? null,
    mimeType: mime,
    date: new Date(message.date * 1000),
    caption,
  };
}

function videoFromMessage(message: Api.Message): TelegramVideo | null {
  return documentFromMessage(message, "video/");
}

/** Lista documentos de um tópico (ou do grupo inteiro se não houver tópico). */
export async function listTopicDocuments(
  link: string,
  topicId: string | null,
  mimePrefix: string,
  limit = 5000,
): Promise<TelegramDocument[]> {
  const client = await getTelegramClient();
  const parsed = parseTelegramLink(link);
  const entity = await client.getEntity(parsed.chatRef as never);
  const documents: TelegramDocument[] = [];
  const id = topicId ? Number(topicId) : null;

  // Com replyTo o próprio Telegram já filtra o tópico. Mensagens antigas podem
  // não trazer topicId no replyTo, por isso não refiltramos nesse caminho.
  const collect = async (replyTo?: number, strictTopic = false) => {
    const iterator = client.iterMessages(entity as never, {
      ...(replyTo ? { replyTo } : {}),
      limit,
      reverse: true,
    });
    for await (const message of iterator) {
      if (!(isApi(message, "Message"))) continue;
      if (id && strictTopic && topicFromMessage(message) !== id && message.id !== id) continue;
      const document = documentFromMessage(message, mimePrefix);
      if (document) documents.push(document);
    }
  };

  try {
    await collect(id ?? undefined);
  } catch (error) {
    logger.warn("Falha ao listar por replyTo; tentando varredura geral", error);
    documents.length = 0;
    await collect(undefined, true);
  }
  return documents;
}

export async function listTopicVideos(link: string, topicId: string | null, limit = 5000): Promise<TelegramVideo[]> {
  return listTopicDocuments(link, topicId, "video/", limit);
}

export async function listTopicPdfs(link: string, topicId: string | null, limit = 5000): Promise<TelegramDocument[]> {
  return listTopicDocuments(link, topicId, "application/pdf", limit);
}

export async function downloadTelegramMedia(messageId: number, link: string, topicId: string | null, outputFile: string) {
  const client = await getTelegramClient();
  const parsed = parseTelegramLink(link);
  const entity = await client.getEntity(parsed.chatRef as never);
  const messages = await client.getMessages(entity as never, { ids: messageId });
  const message = messages?.[0];
  if (!(isApi(message, "Message"))) throw new Error(`Mensagem ${messageId} não encontrada.`);
  const messageTopicId = topicId ? topicFromMessage(message) : null;
  if (topicId && messageTopicId !== null && messageTopicId !== Number(topicId) && message.id !== Number(topicId)) {
    throw new Error("Mensagem não pertence ao tópico configurado.");
  }
  await client.downloadMedia(message, {
    outputFile,
    // Um único arquivo preso não pode travar toda a fila de importação.
    requestTimeout: 15 * 60_000,
  });
  return outputFile;
}

export async function downloadTelegramVideo(messageId: number, link: string, topicId: string | null, outputFile: string) {
  return downloadTelegramMedia(messageId, link, topicId, outputFile);
}

/** Encerra a conexão ao final de um job sem apagar a sessão salva. */
export async function closeTelegramClient() {
  const client = globalForTg.tgClient;
  globalForTg.tgClient = undefined;
  if (client) await client.disconnect().catch(() => undefined);
}

export async function disconnectTelegram() {
  cancelTelegramQrLogin();
  const client = globalForTg.tgClient;
  globalForTg.tgClient = undefined;
  await prisma.credential.deleteMany({
    where: { provider: "telegram", key: { in: ["session", "auth_pending"] } },
  });
  if (client) await client.disconnect().catch(() => undefined);
}
