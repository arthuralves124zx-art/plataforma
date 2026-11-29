import Link from "next/link";
import { cn } from "@/lib/cn";

export function Logo({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <Link href="/dashboard" className={cn("group inline-flex items-center gap-3", className)} aria-label="Lumina — início">
      <span className="relative grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-xl bg-brand-gradient shadow-[0_6px_20px_-6px_rgba(139,112,255,.9)]">
        <span className="absolute h-4 w-4 rotate-45 rounded-[4px] border-2 border-white/90" />
        <span className="absolute h-1.5 w-1.5 rounded-full bg-white" />
      </span>
      {!compact && (
        <span className="leading-none">
          <span className="block font-display text-[17px] font-extrabold tracking-[0.18em] text-white">LUMINA</span>
          <span className="mt-1 block text-[9px] font-semibold uppercase tracking-[0.28em] text-ink-faint">estudos</span>
        </span>
      )}
    </Link>
  );
}
