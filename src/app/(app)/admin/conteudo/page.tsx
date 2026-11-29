import { prisma } from "@/lib/db";
import { AdminContent } from "@/components/admin-content";

export const metadata = { title: "Conteúdo" };

export default async function AdminContentPage() {
  const [subjects, users, setting] = await Promise.all([
    prisma.subject.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { modules: { orderBy: [{ front: "asc" }, { sortOrder: "asc" }, { name: "asc" }], include: { lessons: { orderBy: [{ position: "asc" }] } } } },
    }),
    prisma.user.findMany({ orderBy: { createdAt: "desc" }, select: { id: true, name: true, email: true, role: true, createdAt: true } }),
    prisma.credential.findUnique({ where: { provider_key: { provider: "app", key: "student_login_enabled" } } }),
  ]);

  return (
    <AdminContent
      subjects={subjects.map((s) => ({
        ...s,
        modules: s.modules.map((m) => ({
          ...m,
          lessons: m.lessons.map((l) => ({
            ...l,
            sizeBytes: l.sizeBytes ? Number(l.sizeBytes) : null,
          })),
        })),
      }))}
      users={users.map((u) => ({ ...u, createdAt: u.createdAt.toISOString() }))}
      studentLoginEnabled={setting?.value === "true"}
    />
  );
}
