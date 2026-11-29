import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/db";
import { createUser, enableStudentLogin, loginAs, makeRequest } from "./helpers";
import { GET as streamGet, HEAD as streamHead } from "../src/app/api/stream/[lessonId]/route";

const suffix = Date.now().toString(36);
let lessonId: string;
let token: string;
let csrf: string;
let anonymousToken: string;

beforeAll(async () => {
  await enableStudentLogin();
  const email = `stream-${suffix}@test.local`;
  await createUser(email, "STUDENT");
  const session = await loginAs(email);
  token = session.token;
  csrf = session.csrf;

  const otherEmail = `other-${suffix}@test.local`;
  await createUser(otherEmail, "STUDENT");
  anonymousToken = (await loginAs(otherEmail)).token;

  const subject = await prisma.subject.create({ data: { name: `Stream ${suffix}`, slug: `stream-${suffix}` } });
  const module = await prisma.module.create({ data: { subjectId: subject.id, name: "Módulo", slug: "modulo" } });
  const lesson = await prisma.lesson.create({
    data: {
      moduleId: module.id, title: "Streaming", position: 0,
      storageBackend: "local", storageKey: "range-fixture.mp4",
      mimeType: "video/mp4", sizeBytes: BigInt(65536), importStatus: "ready",
    },
  });
  lessonId = lesson.id;
});

describe("Streaming seguro com HTTP Range", () => {
  it("exige autenticação", async () => {
    const response = await streamGet(makeRequest(`/api/stream/${lessonId}`), { params: Promise.resolve({ lessonId }) });
    expect(response.status).toBe(401);
  });

  it("entrega arquivo completo com 200 e cabeçalhos corretos", async () => {
    const response = await streamGet(makeRequest(`/api/stream/${lessonId}`, { token }), { params: Promise.resolve({ lessonId }) });
    expect(response.status).toBe(200);
    expect(response.headers.get("Accept-Ranges")).toBe("bytes");
    expect(response.headers.get("Content-Length")).toBe("65536");
    expect(response.headers.get("Cache-Control")).toContain("private");
    expect((await response.arrayBuffer()).byteLength).toBe(65536);
  });

  it("entrega 206 com Content-Range e apenas os bytes solicitados", async () => {
    const response = await streamGet(
      makeRequest(`/api/stream/${lessonId}`, { token, headers: { Range: "bytes=1000-1099" } }),
      { params: Promise.resolve({ lessonId }) },
    );
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe("bytes 1000-1099/65536");
    expect(response.headers.get("Content-Length")).toBe("100");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes.length).toBe(100);
    expect(bytes[0]).toBe(1000 % 251);
  });

  it("suporta ranges abertos e sufixo", async () => {
    const open = await streamGet(
      makeRequest(`/api/stream/${lessonId}`, { token, headers: { Range: "bytes=65000-" } }),
      { params: Promise.resolve({ lessonId }) },
    );
    expect(open.status).toBe(206);
    expect(open.headers.get("Content-Range")).toBe("bytes 65000-65535/65536");

    const suffix = await streamGet(
      makeRequest(`/api/stream/${lessonId}`, { token, headers: { Range: "bytes=-10" } }),
      { params: Promise.resolve({ lessonId }) },
    );
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get("Content-Range")).toBe("bytes 65526-65535/65536");
  });

  it("responde 416 para intervalo inválido", async () => {
    const response = await streamGet(
      makeRequest(`/api/stream/${lessonId}`, { token, headers: { Range: "bytes=999999-" } }),
      { params: Promise.resolve({ lessonId }) },
    );
    expect(response.status).toBe(416);
    expect(response.headers.get("Content-Range")).toBe("bytes */65536");
  });

  it("suporta HEAD com os mesmos cabeçalhos", async () => {
    const response = await streamHead(
      makeRequest(`/api/stream/${lessonId}`, { token, headers: { Range: "bytes=0-9" }, method: "HEAD" }),
      { params: Promise.resolve({ lessonId }) },
    );
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Length")).toBe("10");
  });

  it("qualquer usuário autenticado pode assistir, mas apenas o dono da sessão é aceito", async () => {
    const valid = await streamGet(makeRequest(`/api/stream/${lessonId}`, { token: anonymousToken }), { params: Promise.resolve({ lessonId }) });
    expect(valid.status).toBe(200);
    const invalid = await streamGet(makeRequest(`/api/stream/${lessonId}`, { token: "sessao-invalida" }), { params: Promise.resolve({ lessonId }) });
    expect(invalid.status).toBe(401);
    expect(csrf).toBeTruthy();
  });
});
