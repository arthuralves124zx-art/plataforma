import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/db";
import { resetTranscriptArtifacts } from "../src/lib/ai/store";
import { startTranscriptSchema } from "../src/lib/ai/schemas";

const suffix = Date.now().toString(36);

let subjectId = "";
let moduleId = "";
let lessonId = "";
let transcriptId = "";

beforeAll(async () => {
  const subject = await prisma.subject.create({
    data: { name: `Matéria IA ${suffix}`, slug: `materia-ia-${suffix}` },
  });
  subjectId = subject.id;
  const module = await prisma.module.create({
    data: { subjectId, name: `Módulo IA ${suffix}`, slug: `modulo-ia-${suffix}` },
  });
  moduleId = module.id;
  const lesson = await prisma.lesson.create({
    data: {
      moduleId,
      title: `Aula IA ${suffix}`,
      durationSec: 120,
      driveFileId: `drive-ia-${suffix}`,
      importStatus: "ready",
    },
  });
  lessonId = lesson.id;
});

afterAll(async () => {
  await prisma.aiProcessingLock.deleteMany({ where: { lessonId } });
  await prisma.lessonTranscriptSegment.deleteMany({ where: { lessonId } });
  await prisma.lessonStudyMaterial.deleteMany({ where: { lessonId } });
  await prisma.lessonTranscript.deleteMany({ where: { lessonId } });
  if (lessonId) await prisma.lesson.delete({ where: { id: lessonId } }).catch(() => undefined);
  if (moduleId) await prisma.module.delete({ where: { id: moduleId } }).catch(() => undefined);
  if (subjectId) await prisma.subject.delete({ where: { id: subjectId } }).catch(() => undefined);
});

describe("reinício da análise do assistente", () => {
  it("aceita restart no schema, com padrão false", () => {
    const base = startTranscriptSchema.parse({ lessonId: "aula-1" });
    expect(base.restart).toBe(false);
    const restart = startTranscriptSchema.parse({ lessonId: "aula-1", restart: true });
    expect(restart.restart).toBe(true);
  });

  it("apaga transcrição, segmentos e material sem tocar na aula", async () => {
    const transcript = await prisma.lessonTranscript.create({
      data: {
        lessonId,
        status: "completed",
        textFull: "texto antigo",
        coverageJson: JSON.stringify([{ start: 0, end: 120 }]),
      },
    });
    transcriptId = transcript.id;
    await prisma.lessonTranscriptSegment.create({
      data: { transcriptId, lessonId, seq: 0, startSec: 0, endSec: 120, text: "texto antigo" },
    });
    await prisma.lessonStudyMaterial.create({
      data: { lessonId, transcriptId, status: "completed", summaryJson: "{}" },
    });

    await resetTranscriptArtifacts(lessonId);

    expect(await prisma.lessonTranscript.count({ where: { lessonId } })).toBe(0);
    expect(await prisma.lessonTranscriptSegment.count({ where: { lessonId } })).toBe(0);
    expect(await prisma.lessonStudyMaterial.count({ where: { lessonId } })).toBe(0);
    expect(await prisma.lesson.count({ where: { id: lessonId } })).toBe(1);
    transcriptId = "";
    expect(transcriptId).toBe("");
  });

  it("rota start com restart recria a transcrição e mantém a aula", async () => {
    process.env.AI_ASSISTANT_ENABLED = "true";
    const helpers = await import("./helpers");
    const { POST } = await import("../src/app/api/ai/transcript/start/route");

    const email = `reinicio-ia-${suffix}@test.local`;
    await helpers.enableStudentLogin();
    await helpers.createUser(email, "STUDENT");
    const session = await helpers.loginAs(email);

    const old = await prisma.lessonTranscript.create({
      data: { lessonId, status: "completed", textFull: "antigo" },
    });
    await prisma.lessonTranscriptSegment.create({
      data: { transcriptId: old.id, lessonId, seq: 0, startSec: 0, endSec: 120, text: "antigo" },
    });
    await prisma.lessonStudyMaterial.create({
      data: { lessonId, transcriptId: old.id, status: "completed", summaryJson: "{}" },
    });

    const response = await POST(
      helpers.makeRequest("/api/ai/transcript/start", {
        method: "POST",
        body: { lessonId, restart: true },
        token: session.token,
        csrf: session.csrf,
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { cached: boolean; sessionId?: string; nextSeq?: number };
    expect(body.cached).toBe(false);
    expect(body.sessionId).toBeTruthy();
    expect(body.nextSeq).toBe(0);

    expect(await prisma.lessonTranscriptSegment.count({ where: { lessonId } })).toBe(0);
    expect(await prisma.lessonStudyMaterial.count({ where: { lessonId } })).toBe(0);
    const current = await prisma.lessonTranscript.findUnique({ where: { lessonId } });
    expect(current?.id).toBe(body.sessionId);
    expect(current?.status).toBe("starting");

    await prisma.user.deleteMany({ where: { email } });
  });
});
