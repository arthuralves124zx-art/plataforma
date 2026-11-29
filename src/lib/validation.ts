import { z } from "zod";

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, "Informe usuário ou e-mail.").max(200),
  password: z.string().min(1, "Informe a senha.").max(200),
});

export const subjectSchema = z.object({
  name: z.string().trim().min(2, "Nome muito curto.").max(80),
  description: z.string().trim().max(500).default(""),
  icon: z.string().trim().max(40).default("Atom"),
  accent: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").default("#8b70ff"),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(0),
});

export const moduleSchema = z.object({
  subjectId: z.string().min(1),
  name: z.string().trim().min(2, "Nome muito curto.").max(80),
  description: z.string().trim().max(500).default(""),
  icon: z.string().trim().max(40).default("Layers"),
  accent: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").default("#8b70ff"),
  front: z.enum(["F1", "F2", "F3"]).default("F1"),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(0),
});

export const lessonSchema = z.object({
  moduleId: z.string().min(1),
  title: z.string().trim().min(2, "Título muito curto.").max(160),
  description: z.string().trim().max(1000).default(""),
  position: z.coerce.number().int().min(0).max(9999).default(0),
  durationSec: z.coerce.number().int().min(0).max(60 * 60 * 24).nullable().optional(),
  storageBackend: z.enum(["drive", "local"]).default("drive"),
  storageKey: z.string().trim().max(500).nullable().optional(),
  driveFileId: z.string().trim().max(200).nullable().optional(),
});

export const progressSchema = z.object({
  lessonId: z.string().min(1),
  positionSec: z.coerce.number().min(0).max(60 * 60 * 24),
  durationSec: z.coerce.number().int().min(0).max(60 * 60 * 24).optional(),
  completed: z.boolean().optional(),
});

const drawingDataUrl = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export const noteDrawingSchema = z.string().max(2_500_000).regex(drawingDataUrl, "Desenho inválido.").nullable().optional();

export const noteSchema = z.object({
  lessonId: z.string().min(1),
  content: z.string().trim().max(20_000).default(""),
  drawing: noteDrawingSchema,
  positionSec: z.coerce.number().min(0).max(60 * 60 * 24).nullable().optional(),
}).refine((data) => data.content.trim().length > 0 || Boolean(data.drawing), {
  message: "Escreva algo ou desenhe antes de salvar.",
});

export const noteUpdateSchema = z.object({
  content: z.string().trim().max(20_000).optional(),
  drawing: noteDrawingSchema,
  positionSec: z.coerce.number().min(0).max(60 * 60 * 24).nullable().optional(),
}).refine((data) => data.content !== undefined || data.drawing !== undefined || data.positionSec !== undefined, {
  message: "Nada foi alterado.",
});

export const userSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(10, "A senha deve ter ao menos 10 caracteres.").max(200),
  role: z.enum(["STUDENT", "ADMIN"]).default("STUDENT"),
});

export const telegramTopicSchema = z.object({
  name: z.string().trim().min(2).max(120),
  link: z.string().trim().url().max(500),
  subjectId: z.string().min(1),
  moduleId: z.string().min(1),
  topicId: z.string().trim().max(40).nullable().optional(),
  autoImport: z.boolean().default(false),
});

export function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "item";
}
