import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/db";
import { createUser, csrfForLogin, enableStudentLogin, loginAs, makeRequest } from "./helpers";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { POST as createSubject } from "../src/app/api/admin/subjects/route";
import { POST as createModule } from "../src/app/api/admin/modules/route";
import { POST as createLesson } from "../src/app/api/admin/lessons/route";
import { POST as reorder } from "../src/app/api/admin/reorder/route";
import { POST as saveProgress } from "../src/app/api/progress/route";
import { GET as getLesson } from "../src/app/api/lessons/[id]/route";

const suffix = Date.now().toString(36);
let adminEmail: string;
let studentEmail: string;
let admin: Awaited<ReturnType<typeof loginAs>>;
let student: Awaited<ReturnType<typeof loginAs>>;

async function attemptLogin(body: { identifier: string; password: string }) {
  return loginPost(makeRequest("/api/auth/login", { method: "POST", body, csrf: await csrfForLogin() }));
}

beforeAll(async () => {
  await enableStudentLogin();
  adminEmail = `admin-${suffix}@test.local`;
  studentEmail = `student-${suffix}@test.local`;
  await createUser(adminEmail, "ADMIN");
  await createUser(studentEmail, "STUDENT");
  admin = await loginAs(adminEmail);
  student = await loginAs(studentEmail);
});

describe("Autenticação", () => {
  it("autentica com credenciais válidas e devolve cookies HttpOnly", async () => {
    const response = await attemptLogin({ identifier: adminEmail, password: "SenhaForteDeTeste2026!" });
    expect(response.status).toBe(200);
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).not.toContain("SenhaForteDeTeste2026!");
  });

  it("rejeita senha incorreta sem revelar o usuário", async () => {
    const response = await attemptLogin({ identifier: adminEmail, password: "senha-errada" });
    expect(response.status).toBe(401);
    expect((await response.json()).error).toMatch(/incorretos/i);
  });

  it("limita tentativas repetidas", async () => {
    const identifier = `brute-${suffix}@test.local`;
    for (let i = 0; i < 8; i++) {
      await attemptLogin({ identifier, password: "x" });
    }
    const response = await attemptLogin({ identifier, password: "x" });
    expect(response.status).toBe(429);
  });

  it("bloqueia estudante quando a configuração está desativada", async () => {
    const email = `blocked-${suffix}@test.local`;
    await createUser(email, "STUDENT");
    await prisma.credential.upsert({
      where: { provider_key: { provider: "app", key: "student_login_enabled" } },
      create: { provider: "app", key: "student_login_enabled", value: "false" },
      update: { value: "false" },
    });
    const response = await attemptLogin({ identifier: email, password: "SenhaForteDeTeste2026!" });
    expect(response.status).toBe(403);
    await enableStudentLogin();
  });
});

describe("Controle de acesso e CSRF", () => {
  it("bloqueia criação de matéria sem token CSRF", async () => {
    const response = await createSubject(makeRequest("/api/admin/subjects", {
      method: "POST", token: admin.token, body: { name: "Sem CSRF", description: "" },
    }));
    expect(response.status).toBe(403);
  });

  it("bloqueia estudante em rota administrativa", async () => {
    const response = await createSubject(makeRequest("/api/admin/subjects", {
      method: "POST", token: student.token, csrf: student.csrf,
      body: { name: "Negado", description: "" },
    }));
    expect(response.status).toBe(403);
  });

  it("bloqueia acesso anônimo ao catálogo", async () => {
    const { GET } = await import("../src/app/api/catalog/route");
    const response = await GET(makeRequest("/api/catalog"));
    expect(response.status).toBe(401);
  });
});

describe("Gerenciamento de conteúdo", () => {
  let subjectId: string;
  let moduleId: string;
  let lessonId: string;

  it("cria matéria, módulo e aula via API", async () => {
    const subjectResponse = await createSubject(makeRequest("/api/admin/subjects", {
      method: "POST", token: admin.token, csrf: admin.csrf,
      body: { name: `Teste ${suffix}`, description: "Matéria de teste", icon: "Atom", accent: "#8b70ff", sortOrder: 99 },
    }));
    expect(subjectResponse.status).toBe(201);
    subjectId = ((await subjectResponse.json()) as { subject: { id: string } }).subject.id;

    const moduleResponse = await createModule(makeRequest("/api/admin/modules", {
      method: "POST", token: admin.token, csrf: admin.csrf,
      body: { subjectId, name: `Módulo ${suffix}`, description: "Módulo de teste", icon: "Layers", accent: "#8b70ff", sortOrder: 0 },
    }));
    expect(moduleResponse.status).toBe(201);
    moduleId = ((await moduleResponse.json()) as { module: { id: string } }).module.id;

    const lessonResponse = await createLesson(makeRequest("/api/admin/lessons", {
      method: "POST", token: admin.token, csrf: admin.csrf,
      body: { moduleId, title: `Aula ${suffix}`, description: "Aula de teste", position: 0, durationSec: 120, storageBackend: "local", storageKey: "range-fixture.mp4" },
    }));
    expect(lessonResponse.status).toBe(201);
    lessonId = ((await lessonResponse.json()) as { lesson: { id: string } }).lesson.id;
    expect(lessonId).toBeTruthy();
  });

  it("reordena aulas e persiste a posição", async () => {
    const second = await createLesson(makeRequest("/api/admin/lessons", {
      method: "POST", token: admin.token, csrf: admin.csrf,
      body: { moduleId, title: `Segunda ${suffix}`, position: 1, storageBackend: "local", storageKey: "range-fixture.mp4" },
    }));
    const secondId = ((await second.json()) as { lesson: { id: string } }).lesson.id;
    const response = await reorder(makeRequest("/api/admin/reorder", {
      method: "POST", token: admin.token, csrf: admin.csrf,
      body: { type: "lesson", ids: [secondId, lessonId] },
    }));
    expect(response.status).toBe(200);
    const positions = await prisma.lesson.findMany({ where: { id: { in: [secondId, lessonId] } }, select: { id: true, position: true } });
    expect(positions.find((p) => p.id === secondId)?.position).toBe(0);
    expect(positions.find((p) => p.id === lessonId)?.position).toBe(1);
  });

  it("salva e retoma progresso da aula", async () => {
    const response = await saveProgress(makeRequest("/api/progress", {
      method: "POST", token: student.token, csrf: student.csrf,
      body: { lessonId, positionSec: 42, durationSec: 120 },
    }));
    expect(response.status).toBe(200);
    expect(((await response.json()) as { progress: { percent: number } }).progress.percent).toBe(35);

    const second = await saveProgress(makeRequest("/api/progress", {
      method: "POST", token: student.token, csrf: student.csrf,
      body: { lessonId, positionSec: 118, durationSec: 120, completed: true },
    }));
    expect(second.status).toBe(200);
    const detail = await getLesson(
      makeRequest(`/api/lessons/${lessonId}`, { token: student.token }),
      { params: Promise.resolve({ id: lessonId }) },
    );
    const payload = (await detail.json()) as { progress: { completed: boolean; positionSec: number } };
    expect(payload.progress.completed).toBe(true);
    expect(payload.progress.positionSec).toBe(118);

    // Um save posterior de posição (sem completed) não pode desfazer a conclusão.
    const completedRow = await prisma.lessonProgress.findFirst({ where: { lessonId } });
    const completedAt = completedRow?.completedAt?.getTime() ?? null;
    const later = await saveProgress(makeRequest("/api/progress", {
      method: "POST", token: student.token, csrf: student.csrf,
      body: { lessonId, positionSec: 30, durationSec: 120 },
    }));
    expect(later.status).toBe(200);
    const laterPayload = (await later.json()) as { progress: { completed: boolean; percent: number } };
    expect(laterPayload.progress.completed).toBe(true);
    expect(laterPayload.progress.percent).toBeGreaterThanOrEqual(95);
    const laterRow = await prisma.lessonProgress.findFirst({ where: { lessonId } });
    expect(laterRow?.positionSec).toBe(30);
    expect(laterRow?.completedAt?.getTime() ?? null).toBe(completedAt);
  });
});
