"use client";

import { useMemo, type MouseEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Bookmark,
  BookOpen,
  ChartNoAxesColumnIncreasing,
  ClipboardList,
  GraduationCap,
  LayoutDashboard,
  LibraryBig,
  NotebookPen,
  PenLine,
  PlugZap,
  Search,
  Settings2,
  ShieldCheck,
} from "lucide-react";
import LiquidGlassExpandableSidebar, {
  type GlassNavGroup,
  type GlassNavItem,
} from "@/components/ui/liquid-glass-expandable-sidebar";

type SidebarUser = { name: string; email: string; role: string };

const roleLabels: Record<string, string> = {
  ADMIN: "Administrador",
  STUDENT: "Estudante",
};

/** Material tuning for the app's dark canvas. */
const sidebarGlass = {
  blur: 14,
  opacity: 0.12,
  saturation: 1.5,
  edge: 0.9,
  distortion: 24,
};

function resolveActiveId(pathname: string) {
  if (pathname.startsWith("/admin/conteudo")) return "admin-conteudo";
  if (pathname.startsWith("/admin/integracoes")) return "admin-integracoes";
  if (pathname.startsWith("/admin/questoes")) return "admin-questoes";
  if (pathname.startsWith("/admin")) return "admin";
  if (pathname.startsWith("/banco-questoes/caderno-erros")) return "banco-caderno";
  if (pathname.startsWith("/banco-questoes/favoritas")) return "banco-favoritas";
  if (pathname.startsWith("/banco-questoes/desempenho")) return "banco-desempenho";
  if (pathname.startsWith("/banco-questoes")) return "banco";
  if (pathname.startsWith("/progresso")) return "progresso";
  if (pathname.startsWith("/anotacoes")) return "anotacoes";
  if (pathname.startsWith("/busca")) return "busca";
  if (pathname.startsWith("/estudos")) return "estudos";
  if (
    pathname.startsWith("/materias") ||
    pathname.startsWith("/modulos") ||
    pathname.startsWith("/assistir")
  ) {
    return "materias";
  }
  return "inicio";
}

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

export function SiteSidebar({
  user,
  expanded,
  onExpandedChange,
  onNavigated,
  mobile = false,
}: {
  user: SidebarUser;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  onNavigated?: () => void;
  mobile?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const activeId = resolveActiveId(pathname ?? "");

  const groups = useMemo<GlassNavGroup[]>(() => {
    const student: GlassNavGroup = {
      label: "Estudar",
      items: [
        { id: "inicio", label: "Início", href: "/dashboard", icon: <LayoutDashboard /> },
        { id: "materias", label: "Matérias", href: "/materias", icon: <BookOpen /> },
        { id: "estudos", label: "Central de Estudos", href: "/estudos", icon: <GraduationCap /> },
        { id: "busca", label: "Buscar", href: "/busca", icon: <Search /> },
        { id: "anotacoes", label: "Anotações", href: "/anotacoes", icon: <PenLine /> },
        { id: "progresso", label: "Progresso", href: "/progresso", icon: <ChartNoAxesColumnIncreasing /> },
      ],
    };
    const questions: GlassNavGroup = {
      label: "Questões",
      items: [
        {
          id: "banco",
          label: "Banco de Questões",
          href: "/banco-questoes",
          icon: <LibraryBig />,
          children: [
            { id: "banco-caderno", label: "Caderno de erros", href: "/banco-questoes/caderno-erros", icon: <NotebookPen /> },
            { id: "banco-favoritas", label: "Favoritas", href: "/banco-questoes/favoritas", icon: <Bookmark /> },
            { id: "banco-desempenho", label: "Desempenho", href: "/banco-questoes/desempenho", icon: <ChartNoAxesColumnIncreasing /> },
          ],
        },
      ],
    };
    if (user.role !== "ADMIN") return [student, questions];
    return [
      student,
      questions,
      {
        label: "Administração",
        items: [
          { id: "admin", label: "Visão geral", href: "/admin", icon: <ShieldCheck /> },
          { id: "admin-questoes", label: "Questões", href: "/admin/questoes", icon: <ClipboardList /> },
          { id: "admin-conteudo", label: "Conteúdo", href: "/admin/conteudo", icon: <Settings2 /> },
          { id: "admin-integracoes", label: "Integrações", href: "/admin/integracoes", icon: <PlugZap /> },
        ],
      },
    ];
  }, [user.role]);

  const onNavigate = (item: GlassNavItem, event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    router.push(item.href);
    onNavigated?.();
  };

  return (
    <LiquidGlassExpandableSidebar
      groups={groups}
      activeId={activeId}
      brand="Luminn"
      brandDetail="Plataforma de estudos"
      brandIcon={<img src="/icon.svg" alt="" />}
      account={{
        id: "conta",
        name: user.name,
        detail: roleLabels[user.role] ?? user.role,
        initials: initials(user.name),
        href: "/dashboard",
      }}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
      onNavigate={onNavigate}
      glass={sidebarGlass}
      className={mobile ? "site-sidebar-mobile" : undefined}
      effects={{ speed: 1 }}
    />
  );
}
