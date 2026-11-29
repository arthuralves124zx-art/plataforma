"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowDown, ArrowUp, BookOpen, FolderOpen, Pencil, Plus, Trash2, Users, Video, X } from "lucide-react";
import { apiFetch, formatBytes, formatTime } from "@/lib/client/api";
import { Alert, Badge, Button, Card, Input, Select, Textarea } from "./ui";
import { cn } from "@/lib/cn";
import { FRONT_CODES, frontLabel, groupByFront } from "@/lib/fronts";

type Lesson = {
  id: string; title: string; description: string; position: number; durationSec: number | null;
  importStatus: string; driveFileId: string | null; storageBackend: string; storageKey: string | null; sizeBytes: number | null;
  parentLessonId: string | null;
};
type Module = {
  id: string; subjectId: string; name: string; slug: string; description: string; icon: string; accent: string;
  front: string; sortOrder: number; lessons: Lesson[];
};
type Subject = {
  id: string; name: string; slug: string; description: string; icon: string; accent: string; sortOrder: number; modules: Module[];
};
type UserItem = { id: string; name: string; email: string; role: string; createdAt: string };
type FormData = Record<string, string | number>;

const sections = [
  { key: "subjects", label: "Matérias", icon: BookOpen },
  { key: "modules", label: "Módulos", icon: FolderOpen },
  { key: "lessons", label: "Aulas", icon: Video },
  { key: "users", label: "Usuários", icon: Users },
] as const;
type Section = (typeof sections)[number]["key"];

export function AdminContent({ subjects, users, studentLoginEnabled }: { subjects: Subject[]; users: UserItem[]; studentLoginEnabled: boolean }) {
  const router = useRouter();
  const [section, setSection] = useState<Section>("subjects");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [dialog, setDialog] = useState<{ type: string; item?: unknown } | null>(null);
  const [studentLogin, setStudentLogin] = useState(studentLoginEnabled);

  async function mutate(url: string, method: string, body?: unknown, okMessage = "Alterações salvas.") {
    setError("");
    setSuccess("");
    try {
      await apiFetch(url, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      setSuccess(okMessage);
      setDialog(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao salvar.");
    }
  }

  async function reorder(type: "subject" | "module" | "lesson", ids: string[]) {
    if (!ids.length) return;
    await mutate("/api/admin/reorder", "POST", { type, ids }, "Ordem atualizada.");
  }

  function move<T extends { id: string }>(list: T[], index: number, delta: number): string[] {
    const next = [...list];
    const target = index + delta;
    if (target < 0 || target >= next.length) return [];
    [next[index], next[target]] = [next[target]!, next[index]!];
    return next.map((item) => item.id);
  }

  /** Reordena por bloco: a aula fonte e seus exemplos viajam juntos. */
  function lessonBlocks(lessons: Lesson[]): Lesson[][] {
    const blocks: Lesson[][] = [];
    for (const lesson of lessons) {
      if (!lesson.parentLessonId || !blocks.length) blocks.push([lesson]);
      else blocks[blocks.length - 1]!.push(lesson);
    }
    return blocks;
  }

  function moveLesson(lessons: Lesson[], index: number, delta: number): string[] {
    const blocks = lessonBlocks(lessons);
    const from = blocks.findIndex((block) => block.some((lesson) => lesson.id === lessons[index]?.id));
    const to = from + delta;
    if (from < 0 || to < 0 || to >= blocks.length) return [];
    [blocks[from], blocks[to]] = [blocks[to]!, blocks[from]!];
    return blocks.flat().map((lesson) => lesson.id);
  }

  async function reorderModule(subject: Subject, module: Module, delta: number) {
    const group = subject.modules.filter((item) => (item.front ?? "F1") === (module.front ?? "F1"));
    const index = group.findIndex((item) => item.id === module.id);
    const ids = move(group, index, delta);
    if (ids.length) await reorder("module", ids);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {sections.map((item) => (
          <button key={item.key} onClick={() => setSection(item.key)} className={cn("btn text-sm", section === item.key ? "btn-primary" : "btn-ghost")}>
            <item.icon className="h-4 w-4" /> {item.label}
          </button>
        ))}
      </div>
      {error && <Alert>{error}</Alert>}
      {success && <Alert tone="success">{success}</Alert>}

      {section === "subjects" && (
        <Card className="p-5">
          <div className="mb-5 flex items-center justify-between">
            <h2 className="font-display text-lg font-bold">Matérias</h2>
            <Button size="sm" onClick={() => setDialog({ type: "subject" })}><Plus className="h-4 w-4" /> Nova matéria</Button>
          </div>
          <div className="divide-y divide-surface-border">
            {subjects.map((subject, index) => (
              <div key={subject.id} className="flex flex-wrap items-center gap-3 py-4">
                <span className="h-3 w-3 rounded-full" style={{ background: subject.accent }} />
                <span className="min-w-0 flex-1"><span className="block font-semibold">{subject.name}</span><span className="text-xs text-ink-muted">{subject.modules.length} módulos · /{subject.slug}</span></span>
                <div className="flex gap-1">
                  <button disabled={index === 0} onClick={() => void reorder("subject", move(subjects, index, -1))} className="btn-ghost h-8 w-8 p-0 disabled:opacity-30" aria-label="Subir"><ArrowUp className="h-3.5 w-3.5" /></button>
                  <button disabled={index === subjects.length - 1} onClick={() => void reorder("subject", move(subjects, index, 1))} className="btn-ghost h-8 w-8 p-0 disabled:opacity-30" aria-label="Descer"><ArrowDown className="h-3.5 w-3.5" /></button>
                  <button onClick={() => setDialog({ type: "subject", item: subject })} className="btn-ghost h-8 w-8 p-0" aria-label="Editar"><Pencil className="h-3.5 w-3.5" /></button>
                  <button onClick={() => { if (confirm(`Excluir a matéria "${subject.name}" e todo seu conteúdo?`)) void mutate(`/api/admin/subjects/${subject.id}`, "DELETE", undefined, "Matéria excluída."); }} className="btn-danger h-8 w-8 p-0" aria-label="Excluir"><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {section === "modules" && (
        <Card className="p-5">
          <div className="mb-5 flex items-center justify-between"><h2 className="font-display text-lg font-bold">Módulos</h2><Button size="sm" onClick={() => setDialog({ type: "module" })}><Plus className="h-4 w-4" /> Novo módulo</Button></div>
          <div className="space-y-6">
            {subjects.map((subject) => {
              const fronts = groupByFront(subject.modules, subject.name);
              return (
                <div key={subject.id}>
                  <p className="eyebrow mb-3">{subject.name}</p>
                  {!fronts.length && <p className="rounded-xl border border-surface-border px-3 py-6 text-center text-xs text-ink-muted">Nenhum módulo.</p>}
                  <div className="space-y-5">
                    {fronts.map((group) => (
                      <div key={group.code}>
                        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                          <p className="text-sm font-semibold">{group.label}</p>
                          <span className="text-[11px] text-ink-faint">{group.modules.length} módulos</span>
                        </div>
                        <div className="divide-y divide-surface-border rounded-xl border border-surface-border">
                          {group.modules.map((module, index) => (
                            <div key={module.id} className="flex flex-wrap items-center gap-3 px-3 py-3">
                              <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{module.name}</span><span className="text-xs text-ink-muted">{module.lessons.length} aulas</span></span>
                              <div className="flex gap-1">
                                <button disabled={index === 0} onClick={() => void reorderModule(subject, module, -1)} className="btn-ghost h-8 w-8 p-0 disabled:opacity-30" aria-label="Subir"><ArrowUp className="h-3.5 w-3.5" /></button>
                                <button disabled={index === group.modules.length - 1} onClick={() => void reorderModule(subject, module, 1)} className="btn-ghost h-8 w-8 p-0 disabled:opacity-30" aria-label="Descer"><ArrowDown className="h-3.5 w-3.5" /></button>
                                <button onClick={() => setDialog({ type: "module", item: module })} className="btn-ghost h-8 w-8 p-0" aria-label="Editar"><Pencil className="h-3.5 w-3.5" /></button>
                                <button onClick={() => { if (confirm(`Excluir o módulo "${module.name}" e suas aulas?`)) void mutate(`/api/admin/modules/${module.id}`, "DELETE", undefined, "Módulo excluído."); }} className="btn-danger h-8 w-8 p-0" aria-label="Excluir"><Trash2 className="h-3.5 w-3.5" /></button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {section === "lessons" && (
        <Card className="p-5">
          <div className="mb-5 flex items-center justify-between"><h2 className="font-display text-lg font-bold">Aulas</h2><Button size="sm" onClick={() => setDialog({ type: "lesson" })}><Plus className="h-4 w-4" /> Nova aula</Button></div>
          <div className="space-y-6">
            {subjects.map((subject) => subject.modules.map((module) => (
              <div key={module.id}>
                <p className="eyebrow mb-3">{subject.name} · {frontLabel(subject.name, module.front)} · {module.name}</p>
                <div className="divide-y divide-surface-border rounded-xl border border-surface-border">
                  {module.lessons.map((lesson, index) => {
                    const prev = module.lessons[index - 1];
                    const next = module.lessons[index + 1];
                    const firstInBlock = lesson.parentLessonId ? prev?.parentLessonId !== lesson.parentLessonId : index === 0;
                    const lastInBlock = lesson.parentLessonId ? !next || next.parentLessonId !== lesson.parentLessonId : index === module.lessons.length - 1;
                    return (
                      <div key={lesson.id} className={`flex flex-wrap items-center gap-3 px-3 py-3 ${lesson.parentLessonId ? "pl-6 sm:pl-8" : ""}`}>
                        <Badge tone={lesson.importStatus === "ready" ? "green" : "amber"}>{lesson.importStatus}</Badge>
                        {lesson.parentLessonId && <Badge tone="neutral">Exemplo</Badge>}
                        <span className="min-w-0 flex-1"><span className={`block truncate ${lesson.parentLessonId ? "text-[13px] text-ink-muted" : "text-sm font-medium"}`}>{lesson.title}</span><span className="text-xs text-ink-muted">{formatTime(lesson.durationSec)} · {formatBytes(lesson.sizeBytes)} · {lesson.storageBackend}</span></span>
                        <div className="flex gap-1">
                          <button disabled={firstInBlock} onClick={() => void reorder("lesson", moveLesson(module.lessons, index, -1))} className="btn-ghost h-8 w-8 p-0 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                          <button disabled={lastInBlock} onClick={() => void reorder("lesson", moveLesson(module.lessons, index, 1))} className="btn-ghost h-8 w-8 p-0 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                          <button onClick={() => setDialog({ type: "lesson", item: lesson })} className="btn-ghost h-8 w-8 p-0"><Pencil className="h-3.5 w-3.5" /></button>
                          <button onClick={() => { if (confirm(`Excluir a aula "${lesson.title}"?`)) void mutate(`/api/admin/lessons/${lesson.id}`, "DELETE", undefined, "Aula excluída."); }} className="btn-danger h-8 w-8 p-0"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </div>
                    );
                  })}
                  {!module.lessons.length && <p className="px-3 py-6 text-center text-xs text-ink-muted">Nenhuma aula. Importe pelo Telegram ou cadastre manualmente.</p>}
                </div>
              </div>
            )))}
          </div>
        </Card>
      )}

      {section === "users" && (
        <div className="space-y-5">
          <Card className="p-5">
            <div className="mb-5 flex items-center justify-between"><div><h2 className="font-display text-lg font-bold">Usuários</h2><p className="mt-1 text-xs text-ink-muted">Cadastro é fechado ao público por padrão.</p></div><Button size="sm" onClick={() => setDialog({ type: "user" })}><Plus className="h-4 w-4" /> Novo usuário</Button></div>
            <div className="divide-y divide-surface-border">
              {users.map((user) => (
                <div key={user.id} className="flex flex-wrap items-center gap-3 py-3.5">
                  <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-500/10 text-xs font-bold text-brand-200">{user.name[0]?.toUpperCase()}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{user.name}</span><span className="text-xs text-ink-muted">{user.email}</span></span>
                  <Select value={user.role} onChange={(e) => void mutate(`/api/admin/users/${user.id}`, "PATCH", { role: e.target.value }, "Permissão atualizada.")} className="w-32 py-2 text-xs">
                    <option value="STUDENT">Estudante</option><option value="ADMIN">Admin</option>
                  </Select>
                  <Button size="sm" variant="ghost" onClick={() => setDialog({ type: "user", item: user })}>Editar</Button>
                  <button onClick={() => { if (confirm(`Excluir usuário ${user.email}?`)) void mutate(`/api/admin/users/${user.id}`, "DELETE", undefined, "Usuário excluído."); }} className="btn-danger h-9 w-9 p-0"><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
              ))}
            </div>
          </Card>
          <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div><h3 className="text-sm font-semibold">Permitir login de estudantes</h3><p className="mt-1 text-xs text-ink-muted">Quando desativado, apenas administradores entram na plataforma.</p></div>
            <Button variant={studentLogin ? "subtle" : "ghost"} onClick={() => { setStudentLogin(!studentLogin); void mutate("/api/admin/settings", "POST", { studentLoginEnabled: !studentLogin }, "Configuração atualizada."); }}>
              {studentLogin ? "Ativado" : "Desativado"}
            </Button>
          </Card>
        </div>
      )}

      <Dialog.Root open={Boolean(dialog)} onOpenChange={(open) => !open && setDialog(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[min(94vw,540px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-surface-border bg-surface-raised p-6 shadow-2xl">
            <div className="mb-5 flex items-center justify-between">
              <Dialog.Title className="font-display text-lg font-bold">{dialog?.type === "subject" ? "Matéria" : dialog?.type === "module" ? "Módulo" : dialog?.type === "lesson" ? "Aula" : "Usuário"}</Dialog.Title>
              <Dialog.Close className="btn-ghost h-8 w-8 p-0"><X className="h-4 w-4" /></Dialog.Close>
            </div>
            {dialog?.type === "subject" && <SubjectForm subject={dialog.item as Subject | undefined} onSave={(body) => void mutate(dialog.item ? `/api/admin/subjects/${(dialog.item as Subject).id}` : "/api/admin/subjects", dialog.item ? "PATCH" : "POST", body)} />}
            {dialog?.type === "module" && <ModuleForm module={dialog.item as Module | undefined} subjects={subjects} onSave={(body) => void mutate(dialog.item ? `/api/admin/modules/${(dialog.item as Module).id}` : "/api/admin/modules", dialog.item ? "PATCH" : "POST", body)} />}
            {dialog?.type === "lesson" && <LessonForm lesson={dialog.item as Lesson | undefined} subjects={subjects} onSave={(body) => void mutate(dialog.item ? `/api/admin/lessons/${(dialog.item as Lesson).id}` : "/api/admin/lessons", dialog.item ? "PATCH" : "POST", body)} />}
            {dialog?.type === "user" && <UserForm user={dialog.item as UserItem | undefined} onSave={(body) => void mutate(dialog.item ? `/api/admin/users/${(dialog.item as UserItem).id}` : "/api/admin/users", dialog.item ? "PATCH" : "POST", body)} />}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><label className="label">{label}</label>{children}</div>;
}

function useFormState(initial: FormData) {
  const [form, setForm] = useState<FormData>(initial);
  const field = (key: string) => ({
    value: form[key] ?? "",
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setForm((prev) => ({ ...prev, [key]: event.target.value })),
  });
  return { form, setForm, field };
}

function SubjectForm({ subject, onSave }: { subject?: Subject; onSave: (body: FormData) => void }) {
  const { form, field } = useFormState({
    name: subject?.name ?? "", description: subject?.description ?? "", icon: subject?.icon ?? "Atom",
    accent: subject?.accent ?? "#8b70ff", sortOrder: subject?.sortOrder ?? 0,
  });
  return (
    <div className="space-y-4">
      <Field label="Nome"><Input {...field("name")} placeholder="Ex.: Química" /></Field>
      <Field label="Descrição"><Textarea {...field("description")} /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Ícone (Lucide)"><Input {...field("icon")} /></Field>
        <Field label="Cor de destaque"><Input type="color" {...field("accent")} className="h-12 p-1" /></Field>
      </div>
      <Field label="Ordem"><Input type="number" min={0} {...field("sortOrder")} /></Field>
      <Button className="w-full" onClick={() => onSave(form)}>Salvar matéria</Button>
    </div>
  );
}

function ModuleForm({ module, subjects, onSave }: { module?: Module; subjects: Subject[]; onSave: (body: FormData) => void }) {
  const { form, field } = useFormState({
    subjectId: module?.subjectId ?? subjects[0]?.id ?? "", name: module?.name ?? "",
    description: module?.description ?? "", icon: module?.icon ?? "Layers",
    accent: module?.accent ?? "#8b70ff", front: module?.front ?? "F1", sortOrder: module?.sortOrder ?? 0,
  });
  const selectedSubjectName = subjects.find((s) => s.id === form.subjectId)?.name ?? "";
  return (
    <div className="space-y-4">
      <Field label="Matéria"><Select {...field("subjectId")} disabled={Boolean(module)}>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
      <Field label="Frente"><Select {...field("front")}>{FRONT_CODES.map((code) => <option key={code} value={code}>{frontLabel(selectedSubjectName, code)}</option>)}</Select></Field>
      <Field label="Nome"><Input {...field("name")} /></Field>
      <Field label="Descrição"><Textarea {...field("description")} /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Ícone"><Input {...field("icon")} /></Field>
        <Field label="Cor"><Input type="color" {...field("accent")} className="h-12 p-1" /></Field>
      </div>
      <Field label="Ordem"><Input type="number" min={0} {...field("sortOrder")} /></Field>
      <Button className="w-full" onClick={() => onSave(form)}>Salvar módulo</Button>
    </div>
  );
}

function LessonForm({ lesson, subjects, onSave }: { lesson?: Lesson; subjects: Subject[]; onSave: (body: FormData) => void }) {
  const allModules = subjects.flatMap((s) => s.modules.map((m) => ({ ...m, subjectName: s.name })));
  const { form, field } = useFormState({
    moduleId: lesson?.id ? "" : (allModules[0]?.id ?? ""),
    title: lesson?.title ?? "", description: lesson?.description ?? "",
    durationSec: lesson?.durationSec ?? "", position: lesson?.position ?? 0,
    storageBackend: "drive", driveFileId: "", storageKey: "",
  });
  return (
    <div className="space-y-4">
      <Field label="Módulo"><Select {...field("moduleId")} disabled={Boolean(lesson)}>{allModules.map((m) => <option key={m.id} value={m.id}>{m.subjectName} · {m.name}</option>)}</Select></Field>
      <Field label="Título"><Input {...field("title")} /></Field>
      <Field label="Descrição"><Textarea {...field("description")} /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Duração (s)"><Input type="number" min={0} {...field("durationSec")} /></Field>
        <Field label="Posição"><Input type="number" min={0} {...field("position")} /></Field>
      </div>
      {!lesson && (
        <>
          <Field label="Backend"><Select {...field("storageBackend")}><option value="drive">Google Drive</option><option value="local">Arquivo local (desenvolvimento)</option></Select></Field>
          <Field label="ID do arquivo no Drive"><Input {...field("driveFileId")} placeholder="Obrigatório para backend Drive" /></Field>
          <Field label="Chave do arquivo local"><Input {...field("storageKey")} placeholder="Ex.: range-fixture.mp4" /></Field>
        </>
      )}
      <Button className="w-full" onClick={() => onSave(form)}>Salvar aula</Button>
    </div>
  );
}

function UserForm({ user, onSave }: { user?: UserItem; onSave: (body: FormData) => void }) {
  const { form, field } = useFormState({ name: user?.name ?? "", email: user?.email ?? "", password: "" });
  return (
    <div className="space-y-4">
      <Field label="Nome"><Input {...field("name")} /></Field>
      <Field label="E-mail"><Input type="email" {...field("email")} /></Field>
      {!user && <Field label="Senha (mín. 10 caracteres)"><Input type="password" {...field("password")} /></Field>}
      <Button className="w-full" onClick={() => onSave(form)}>{user ? "Salvar usuário" : "Criar usuário"}</Button>
    </div>
  );
}
