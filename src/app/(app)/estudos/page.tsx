import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { aiAssistantEnabled } from "@/lib/env";
import { listModuleCards } from "@/lib/study-hub/store";
import { StudyHub } from "@/components/study-hub/study-hub";

export const metadata = { title: "Central de Estudos" };
export const dynamic = "force-dynamic";

export default async function StudyHubPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const data = await listModuleCards(user.id);
  return <StudyHub initialData={data} aiEnabled={aiAssistantEnabled()} />;
}
