import { notFound, redirect } from "next/navigation";
import { aiAssistantEnabled, env } from "@/lib/env";
import { currentUser } from "@/lib/auth";
import { getModuleDetail } from "@/lib/study-hub/store";
import { MODULE_SECTIONS, type ModuleSectionId } from "@/lib/study-hub/types";
import { ModuleHub } from "@/components/study-hub/module-hub";

export const dynamic = "force-dynamic";

function parseSection(value: string | undefined): ModuleSectionId | undefined {
  return value && (MODULE_SECTIONS as readonly string[]).includes(value) ? (value as ModuleSectionId) : undefined;
}

export default async function StudyModulePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ section?: string; item?: string }>;
}) {
  const { id } = await params;
  const { section, item } = await searchParams;
  const user = await currentUser();
  if (!user) redirect("/login");
  const data = await getModuleDetail(id, user.id, {
    aiConfigured: Boolean(env.GEMINI_API_KEY),
    aiEnabled: aiAssistantEnabled(),
  });
  if (!data) notFound();
  return <ModuleHub initialData={data} initialSection={parseSection(section)} focusItem={item ?? null} />;
}
