import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Lumina — Plataforma de estudos", template: "%s · Lumina" },
  description: "Sua sala de aula privada: aulas em vídeo organizadas, progresso salvo e streaming seguro.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR" className="dark">
      <body>{children}</body>
    </html>
  );
}
