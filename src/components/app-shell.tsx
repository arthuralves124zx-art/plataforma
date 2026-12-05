"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  BookOpen,
  ChartNoAxesColumnIncreasing,
  ChevronDown,
  GraduationCap,
  LayoutDashboard,
  LibraryBig,
  LogOut,
  Menu,
  PenLine,
  Search,
  X,
} from "lucide-react";
import { Logo } from "./logo";
import { SiteSidebar } from "./site-sidebar";
import { SpotlightTracker } from "./ui/spotlight-card";
import { cn } from "@/lib/cn";
import { apiFetch, getCookie } from "@/lib/client/api";

type User = { name: string; email: string; role: string };

const studentNav = [
  { href: "/dashboard", label: "Início", icon: LayoutDashboard },
  { href: "/materias", label: "Matérias", icon: BookOpen },
  { href: "/banco-questoes", label: "Questões", icon: LibraryBig },
  { href: "/estudos", label: "Central", icon: GraduationCap },
  { href: "/progresso", label: "Progresso", icon: ChartNoAxesColumnIncreasing },
  { href: "/busca", label: "Buscar", icon: Search },
];

export function AppShell({ user, children }: { user: User; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
  const [query, setQuery] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);

  async function logout() {
    setLoggingOut(true);
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div
      className="min-h-screen transition-[grid-template-columns] duration-500 ease-out lg:grid"
      style={{ gridTemplateColumns: sidebarExpanded ? "300px minmax(0, 1fr)" : "108px minmax(0, 1fr)" }}
    >
      <SpotlightTracker />
      {/* Sidebar desktop (liquid glass) */}
      <aside className="sticky top-0 hidden h-screen shrink-0 items-start p-3 lg:flex">
        <SiteSidebar user={user} expanded={sidebarExpanded} onExpandedChange={setSidebarExpanded} />
      </aside>

      <div className="flex min-w-0 flex-col">
        {/* Topbar */}
        <header className="sticky top-0 z-30 border-b border-surface-border/80 bg-canvas/85 backdrop-blur-xl">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-3 px-3 sm:h-16 sm:px-6 lg:px-8">
            <button className="btn-ghost h-10 w-10 shrink-0 p-0 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Abrir menu">
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0 lg:hidden"><Logo compact /></div>
            <Link href="/busca" className="btn-ghost ml-auto h-10 w-10 shrink-0 p-0 sm:hidden" aria-label="Buscar">
              <Search className="h-5 w-5" />
            </Link>
            <form
              className="relative ml-auto hidden w-full max-w-sm sm:block"
              onSubmit={(e) => {
                e.preventDefault();
                if (query.trim()) router.push(`/busca?q=${encodeURIComponent(query.trim())}`);
              }}
            >
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar aulas e módulos…"
                className="w-full rounded-xl border border-surface-border bg-surface/70 py-2.5 pl-10 pr-4 text-sm outline-none transition placeholder:text-ink-faint focus:border-brand-500/60 focus:ring-4 focus:ring-brand-500/10"
              />
            </form>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger className="flex shrink-0 items-center gap-2 rounded-xl border border-surface-border bg-surface/60 px-2.5 py-1.5 text-sm transition hover:border-brand-500/40 sm:ml-0">
                <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-gradient text-xs font-bold text-white">
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="hidden max-w-32 truncate font-medium sm:block">{user.name}</span>
                <ChevronDown className="h-3.5 w-3.5 text-ink-faint" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" sideOffset={8} className="z-50 w-60 rounded-xl border border-surface-border bg-surface-raised p-1.5 shadow-2xl">
                  <div className="px-3 py-2">
                    <p className="truncate text-sm font-semibold">{user.name}</p>
                    <p className="truncate text-xs text-ink-muted">{user.email}</p>
                  </div>
                  <DropdownMenu.Separator className="my-1 h-px bg-surface-border" />
                  <DropdownMenu.Item asChild>
                    <Link href="/anotacoes" className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm text-ink-muted outline-none hover:bg-white/5 hover:text-ink"><PenLine className="h-4 w-4" /> Minhas anotações</Link>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item asChild>
                    <Link href="/progresso" className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm text-ink-muted outline-none hover:bg-white/5 hover:text-ink">Meu progresso</Link>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={() => void logout()} disabled={loggingOut} className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-300 outline-none hover:bg-red-500/10">
                    <LogOut className="h-4 w-4" /> Sair
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </header>

        <main className="pb-mobile-nav mx-auto w-full max-w-[1440px] flex-1 px-4 pt-6 sm:px-6 sm:pt-8 lg:px-8">{children}</main>

        <footer className="border-t border-surface-border/60 px-6 pb-24 pt-5 text-center text-xs text-ink-faint lg:pb-5">
          Luminn · plataforma privada de estudos
        </footer>
      </div>

      {/* Navegação inferior no mobile */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-surface-border bg-canvas/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden" aria-label="Navegação principal">
        <div className="mx-auto grid max-w-lg grid-cols-6">
          {studentNav.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex min-h-14 flex-col items-center justify-center gap-1 px-1 text-[10px] font-medium transition",
                  active ? "text-brand-200" : "text-ink-faint",
                )}
              >
                <Icon className={cn("h-5 w-5", active && "text-brand-300")} />
                <span className="max-w-full truncate">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setMobileOpen(false)} aria-label="Fechar menu" />
          <div className="relative h-full w-[min(92vw,20rem)] animate-fade-in p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <SiteSidebar user={user} mobile onNavigated={() => setMobileOpen(false)} />
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute right-5 top-5 z-10 grid h-9 w-9 place-items-center rounded-xl border border-surface-border bg-surface/80 text-ink-muted backdrop-blur transition hover:text-ink"
              aria-label="Fechar menu"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
