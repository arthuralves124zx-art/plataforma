import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/db";
import { createUser, enableStudentLogin, loginAs, makeRequest } from "./helpers";
import { GET as listNotes, POST as createNote } from "../src/app/api/notes/route";
import { PATCH as updateNote, DELETE as deleteNote } from "../src/app/api/notes/[id]/route";

const suffix = Date.now().toString(36);
const password = "SenhaForteDeTeste2026!";
const drawing = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

let lessonId: string;
let owner: { token: string; csrf: string };
let other: { token: string; csrf: string };

beforeAll(async () => {
  await enableStudentLogin();
  const ownerEmail = `notes-owner-${suffix}@test.local`;
  const otherEmail = `notes-other-${suffix}@test.local`;
  await createUser(ownerEmail, "STUDENT", password);
  await createUser(otherEmail, "STUDENT", password);
  owner = await loginAs(ownerEmail, password);
  other = await loginAs(otherEmail, password);

  const subject = await prisma.subject.create({
    data: { name: `Anotações ${suffix}`, slug: `anotacoes-${suffix}` },
  });
  const module = await prisma.module.create({
    data: { subjectId: subject.id, name: `Módulo ${suffix}`, slug: `modulo-${suffix}` },
  });
  const lesson = await prisma.lesson.create({
    data: { moduleId: module.id, title: `Aula ${suffix}`, position: 0, storageBackend: "local", storageKey: "range-fixture.mp4" },
  });
  lessonId = lesson.id;
});

describe("Anotações das aulas", () => {
  let noteId: string;

  it("bloqueia acesso anônimo", async () => {
    const response = await listNotes(makeRequest(`/api/notes?lessonId=${lessonId}`));
    expect(response.status).toBe(401);
  });

  it("exige CSRF para criar anotação", async () => {
    const response = await createNote(makeRequest("/api/notes", {
      method: "POST", token: owner.token, body: { lessonId, content: "Sem CSRF" },
    }));
    expect(response.status).toBe(403);
  });

  it("rejeita desenho que não é uma imagem em data URL", async () => {
    const response = await createNote(makeRequest("/api/notes", {
      method: "POST", token: owner.token, csrf: owner.csrf,
      body: { lessonId, content: "Inválido", drawing: "javascript:alert(1)" },
    }));
    expect(response.status).toBe(400);
  });

  it("cria anotação com texto, desenho e horário", async () => {
    const response = await createNote(makeRequest("/api/notes", {
      method: "POST", token: owner.token, csrf: owner.csrf,
      body: { lessonId, content: "[01:20] Rever a fórmula", drawing, positionSec: 80 },
    }));
    expect(response.status).toBe(201);
    const body = (await response.json()) as { note: { id: string; content: string; drawing: string; positionSec: number } };
    noteId = body.note.id;
    expect(body.note.content).toContain("Rever a fórmula");
    expect(body.note.drawing).toBe(drawing);
    expect(body.note.positionSec).toBe(80);
  });

  it("lista todas as anotações com a aula e o módulo para a nova aba", async () => {
    const response = await listNotes(makeRequest("/api/notes", { token: owner.token }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      notes: { id: string; lesson: { id: string; title: string; module: { name: string; subject: { name: string } } } }[];
    };
    const note = body.notes.find((item) => item.id === noteId);
    expect(note?.lesson.id).toBe(lessonId);
    expect(note?.lesson.title).toContain(suffix);
    expect(note?.lesson.module.name).toContain(suffix);
    expect(note?.lesson.module.subject.name).toContain(suffix);
  });

  it("lista apenas as anotações do próprio aluno na aula", async () => {
    const mine = await listNotes(makeRequest(`/api/notes?lessonId=${lessonId}`, { token: owner.token }));
    const body = (await mine.json()) as { notes: { id: string }[] };
    expect(mine.status).toBe(200);
    expect(body.notes.map((note) => note.id)).toContain(noteId);

    const someoneElse = await listNotes(makeRequest(`/api/notes?lessonId=${lessonId}`, { token: other.token }));
    const otherBody = (await someoneElse.json()) as { notes: unknown[] };
    expect(otherBody.notes).toHaveLength(0);
  });

  it("impede que outro aluno altere ou exclua a anotação", async () => {
    const patch = await updateNote(makeRequest(`/api/notes/${noteId}`, {
      method: "PATCH", token: other.token, csrf: other.csrf, body: { content: "Hackeado" },
    }), { params: Promise.resolve({ id: noteId }) });
    expect(patch.status).toBe(404);

    const remove = await deleteNote(makeRequest(`/api/notes/${noteId}`, {
      method: "DELETE", token: other.token, csrf: other.csrf,
    }), { params: Promise.resolve({ id: noteId }) });
    expect(remove.status).toBe(404);
  });

  it("atualiza e exclui a própria anotação", async () => {
    const patch = await updateNote(makeRequest(`/api/notes/${noteId}`, {
      method: "PATCH", token: owner.token, csrf: owner.csrf,
      body: { content: "Texto revisado", drawing: null },
    }), { params: Promise.resolve({ id: noteId }) });
    expect(patch.status).toBe(200);
    const updated = (await patch.json()) as { note: { content: string; drawing: string | null } };
    expect(updated.note.content).toBe("Texto revisado");
    expect(updated.note.drawing).toBeNull();

    const remove = await deleteNote(makeRequest(`/api/notes/${noteId}`, {
      method: "DELETE", token: owner.token, csrf: owner.csrf,
    }), { params: Promise.resolve({ id: noteId }) });
    expect(remove.status).toBe(200);

    const after = await listNotes(makeRequest(`/api/notes?lessonId=${lessonId}`, { token: owner.token }));
    expect(((await after.json()) as { notes: unknown[] }).notes).toHaveLength(0);
  });
});
