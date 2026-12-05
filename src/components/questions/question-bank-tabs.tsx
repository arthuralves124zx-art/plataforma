"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const tabs = [
  { href: "/banco-questoes", label: "Todas as questões" },
  { href: "/banco-questoes/caderno-erros", label: "Caderno de erros" },
  { href: "/banco-questoes/favoritas", label: "Favoritas" },
  { href: "/banco-questoes/desempenho", label: "Desempenho" },
];

export function QuestionBankTabs() {
  const pathname = usePathname();
  return (
    <nav className="mb-6 flex flex-wrap gap-2 border-b border-surface-border pb-1" aria-label="Banco de questões">
      {tabs.map((tab) => {
        const active = tab.href === "/banco-questoes" ? pathname === tab.href : pathname.startsWith(tab.href);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={cn(
              "relative px-3 py-2.5 text-sm font-semibold transition",
              active ? "text-brand-200" : "text-ink-muted hover:text-ink",
            )}
          >
            {tab.label}
            {active && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand-gradient" />}
          </Link>
        );
      })}
    </nav>
  );
}
