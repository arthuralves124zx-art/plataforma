import { currentUser } from "@/lib/auth";
import { listUserNotes } from "@/lib/notes";
import { NotesOverview } from "@/components/notes-overview";

export const metadata = { title: "Anotações" };

export default async function NotesPage() {
  const user = (await currentUser())!;
  const notes = await listUserNotes(user.id);
  const subjects = [...new Map(
    notes.map((note) => [note.lesson.module.subject.slug, {
      slug: note.lesson.module.subject.slug,
      name: note.lesson.module.subject.name,
    }]),
  ).values()];

  return (
    <NotesOverview
      notes={notes.map((note) => ({
        ...note,
        createdAt: note.createdAt.toISOString(),
        updatedAt: note.updatedAt.toISOString(),
      }))}
      subjects={subjects}
    />
  );
}
