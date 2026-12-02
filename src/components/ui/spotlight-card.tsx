"use client";

import * as React from "react";
import { useEffect } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "@/lib/cn";

type GlowColor = "blue" | "purple" | "green" | "red" | "orange";

interface GlowCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children?: React.ReactNode;
  /** Renderiza o filho como elemento raiz (ex.: um <Link/>) em vez de uma <div/>. */
  asChild?: boolean;
  glowColor?: GlowColor;
  size?: "sm" | "md" | "lg";
  width?: string | number;
  height?: string | number;
  /** Ignora `size` e usa `width`/`height` ou as classes de `className`. */
  customSize?: boolean;
}

const glowColorMap: Record<GlowColor, { base: number; spread: number }> = {
  blue: { base: 210, spread: 40 },
  purple: { base: 265, spread: 40 },
  green: { base: 145, spread: 35 },
  red: { base: 0, spread: 30 },
  orange: { base: 30, spread: 30 },
};

const sizeMap = {
  sm: "w-48 h-64",
  md: "w-64 h-80",
  lg: "w-80 h-96",
};

/**
 * Card com brilho que segue o cursor. O rastreamento do ponteiro é feito uma
 * única vez por `SpotlightTracker` (evita um listener global por card).
 */
export function GlowCard({
  children,
  className,
  glowColor = "purple",
  size = "md",
  width,
  height,
  customSize = false,
  asChild = false,
  style,
  ...props
}: GlowCardProps) {
  const Comp = asChild ? Slot : "div";
  const { base, spread } = glowColorMap[glowColor];

  return (
    <Comp
      className={cn("spotlight-card", !customSize && sizeMap[size], !customSize && "aspect-[3/4]", className)}
      style={
        {
          "--glow-base": base,
          "--glow-spread": spread,
          width,
          height,
          ...style,
        } as React.CSSProperties
      }
      {...props}
    >
      {children}
    </Comp>
  );
}

/**
 * Um único listener atualiza as variáveis CSS `--spot-*` do card sob o cursor.
 * Montado uma vez no shell da aplicação.
 */
export function SpotlightTracker() {
  useEffect(() => {
    let frame = 0;
    let pointerX = -1;
    let pointerY = -1;
    let active: HTMLElement | null = null;

    const paint = () => {
      frame = 0;
      if (pointerX < 0 || pointerY < 0) return;
      const target = document.elementFromPoint(pointerX, pointerY);
      const card = target?.closest<HTMLElement>(".card-hover, .spotlight-card") ?? null;

      if (card !== active) {
        if (active) {
          active.style.setProperty("--spot-x", "-9999px");
          active.style.setProperty("--spot-y", "-9999px");
        }
        active = card;
      }
      if (!active) return;

      const rect = active.getBoundingClientRect();
      const localX = pointerX - rect.left;
      const localY = pointerY - rect.top;
      active.style.setProperty("--spot-x", `${localX.toFixed(1)}px`);
      active.style.setProperty("--spot-y", `${localY.toFixed(1)}px`);
      active.style.setProperty("--spot-xp", Math.min(1, Math.max(0, localX / rect.width)).toFixed(3));
      active.style.setProperty("--spot-yp", Math.min(1, Math.max(0, localY / rect.height)).toFixed(3));
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };

    const onPointerMove = (event: PointerEvent) => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      schedule();
    };

    const clear = () => {
      if (active) {
        active.style.setProperty("--spot-x", "-9999px");
        active.style.setProperty("--spot-y", "-9999px");
      }
      active = null;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("resize", schedule, { passive: true });
    document.addEventListener("pointerleave", clear);
    window.addEventListener("blur", clear);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      document.removeEventListener("pointerleave", clear);
      window.removeEventListener("blur", clear);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return null;
}
