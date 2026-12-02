"use client";

import { useId } from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";

function LogoMark({ className }: { className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const gradientId = `luminn-tile-gradient-${uid}`;
  const haloId = `luminn-tile-halo-${uid}`;

  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
      className={cn("shrink-0 overflow-visible", className)}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#4F56F6" />
          <stop offset="100%" stopColor="#7B2BEA" />
        </linearGradient>
        <filter id={haloId} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>
      <rect
        x="4"
        y="4"
        width="40"
        height="40"
        rx="12"
        fill={`url(#${gradientId})`}
        opacity="0.5"
        filter={`url(#${haloId})`}
      />
      <rect x="4" y="4" width="40" height="40" rx="12" fill={`url(#${gradientId})`} />
      <rect
        x="15.5"
        y="15.5"
        width="17"
        height="17"
        rx="2.8"
        transform="rotate(45 24 24)"
        fill="none"
        stroke="#fff"
        strokeWidth="2.9"
      />
    </svg>
  );
}

export function Logo({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <Link
      href="/dashboard"
      aria-label="Luminn — início"
      className={cn("group inline-flex items-center", className)}
    >
      <LogoMark className={compact ? "h-8 w-8" : "h-9 w-9"} />
      {!compact && (
        <>
          <span aria-hidden="true" className="ml-2.5 mr-3 h-9 w-px bg-white/30" />
          <span className="font-display text-[19px] font-medium leading-none tracking-[-0.02em] text-white">
            Luminn
          </span>
        </>
      )}
    </Link>
  );
}
