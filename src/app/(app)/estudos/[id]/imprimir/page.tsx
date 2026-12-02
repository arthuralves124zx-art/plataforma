import { notFound, redirect } from "next/navigation";
import { aiAssistantEnabled, env } from "@/lib/env";
import { currentUser } from "@/lib/auth";
import { getModuleDetail } from "@/lib/study-hub/store";
import { ModulePrintView } from "@/components/study-hub/module-print";

export const dynamic = "force-dynamic";

const SECTIONS = ["summary", "formulas", "review"] as const;
type PrintSection = (typeof SECTIONS)[number];

export default async function PrintModulePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  const { id } = await params;
  const { section } = await searchParams;
  const parsed = SECTIONS.includes(section as PrintSection) ? (section as PrintSection) : "summary";
  const user = await currentUser();
  if (!user) redirect("/login");
  const data = await getModuleDetail(id, user.id, {
    aiConfigured: Boolean(env.GEMINI_API_KEY),
    aiEnabled: aiAssistantEnabled(),
  });
  if (!data) notFound();
  if (!data.consolidation.material) redirect(`/estudos/${id}`);
  return <ModulePrintView data={data} section={parsed} />;
}
