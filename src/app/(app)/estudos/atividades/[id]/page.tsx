import { notFound, redirect } from "next/navigation";
import { GeneratedActivityView } from "@/components/study-hub/generated-activity-view";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { serializeActivityDetail } from "@/lib/questions/activities/serialize";

export const metadata = { title: "Atividade gerada" };
export const dynamic = "force-dynamic";

export default async function GeneratedActivityPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login");

  const { id } = await params;
  const activity = await prisma.questionActivity.findUnique({
    where: { id },
    include: {
      subject: { select: { id: true, name: true, accent: true } },
      topic: { select: { id: true, name: true } },
      items: { orderBy: { position: "asc" } },
    },
  });
  if (!activity || activity.userId !== user.id) notFound();

  return (
    <GeneratedActivityView
      initial={serializeActivityDetail(activity, activity.status === "completed")}
    />
  );
}
