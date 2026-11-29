import { notFound } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { currentUser } from "@/lib/auth";
import { AdminTabs } from "@/components/admin-tabs";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user || user.role !== "ADMIN") notFound();

  return (
    <div>
      <header className="mb-7 flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-xl border border-brand-500/25 bg-brand-500/10"><ShieldCheck className="h-5 w-5 text-brand-300" /></span>
        <div><p className="eyebrow">Área protegida</p><h1 className="font-display text-2xl font-bold">Painel administrativo</h1></div>
      </header>
      <AdminTabs />
      {children}
    </div>
  );
}
