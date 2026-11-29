"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, ArrowRight, LockKeyhole, UserRound } from "lucide-react";
import { Alert, Button, Input } from "./ui";
import { apiFetch, ApiRequestError, getCookie } from "@/lib/client/api";
import { Logo } from "./logo";

export function LoginForm() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // O login exige token CSRF dual-cookie; buscá-lo aqui evita login CSRF.
  useEffect(() => {
    void apiFetch("/api/auth/csrf").catch(() => undefined);
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      if (!getCookie("lumina_csrf")) await apiFetch("/api/auth/csrf");
      await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ identifier, password }),
      });
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Não foi possível entrar. Tente novamente.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="animate-fade-up">
      <div className="mb-9 lg:hidden"><Logo /></div>
      <p className="eyebrow mb-3">Bem-vindo de volta</p>
      <h2 className="font-display text-3xl font-bold tracking-tight">Entre na sua sala</h2>
      <p className="mt-2 text-sm text-ink-muted">Use suas credenciais para continuar estudando.</p>

      <form onSubmit={submit} className="mt-8 space-y-5">
        <div>
          <label className="label" htmlFor="identifier">E-mail ou usuário</label>
          <div className="relative">
            <UserRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <Input id="identifier" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="voce@exemplo.com" className="pl-10" required />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="password">Senha</label>
          <div className="relative">
            <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <Input id="password" type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••••" className="pl-10 pr-12" required />
            <button type="button" onClick={() => setShowPassword((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-ink-faint transition hover:bg-white/5 hover:text-ink" aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}>
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" size="lg" className="w-full" loading={loading}>
          Entrar <ArrowRight className="h-4 w-4" />
        </Button>
      </form>
      <p className="mt-8 text-center text-xs leading-relaxed text-ink-faint">
        Acesso restrito. Contas são criadas pelo administrador da plataforma.
      </p>
    </div>
  );
}
