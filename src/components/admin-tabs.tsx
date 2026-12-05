"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const tabs = [
  { href: "/admin", label: "Visão geral" },
  { href: "/admin/questoes", label: "Questões" },
  { href: "/admin/conteudo", label: "Conteúdo" },
  { href: "/admin/integracoes", label: "Integrações" },
  { href: "/admin/monitor", label: "Monitor S9" },
];

export function AdminTabs() {
  const pathname = usePathname();
  return (
    <nav className="mb-8 flex flex-wrap gap-2 border-b border-surface-border pb-1">
      {tabs.map((tab) => {
        const active = tab.href === "/admin" ? pathname === "/admin" : pathname.startsWith(tab.href);
        return (
          <Link key={tab.href} href={tab.href} className={cn("relative px-4 py-2.5 text-sm font-semibold transition", active ? "text-brand-200" : "text-ink-muted hover:text-ink")}>
            {tab.label}
            {active && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand-gradient" />}
          </Link>
        );
      })}
    </nav>
  );
}
