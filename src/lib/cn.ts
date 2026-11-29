import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Utilitário sem diretiva "use client": pode ser chamado por Server e Client Components. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
