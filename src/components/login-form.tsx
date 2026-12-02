"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, KeyRound, ShieldCheck } from "lucide-react";
import { Alert } from "./ui";
import { Button, Input, Label, PasswordInput } from "./ui/auth-ui";
import { apiFetch, ApiRequestError, getCookie } from "@/lib/client/api";

export function LoginForm() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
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
    <form onSubmit={submit} autoComplete="on" className="flex flex-col gap-7">
      <div className="flex flex-col items-start gap-2">
        <p className="eyebrow">Bem-vindo de volta</p>
        <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">Entre na sua conta</h1>
        <p className="text-sm text-muted-foreground">
          Use seu e-mail ou usuário para continuar estudando.
        </p>
      </div>

      <div className="grid gap-5">
        <div className="grid gap-2">
          <Label htmlFor="identifier">E-mail ou usuário</Label>
          <Input
            id="identifier"
            name="identifier"
            autoComplete="username"
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
            placeholder="voce@exemplo.com"
            required
          />
        </div>

        <PasswordInput
          name="password"
          label="Senha"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="••••••••••"
          required
        />

        {error && <Alert>{error}</Alert>}

        <Button type="submit" size="lg" className="mt-1 w-full" loading={loading}>
          Entrar <ArrowRight className="h-4 w-4" />
        </Button>
      </div>

      <p className="text-xs leading-relaxed text-ink-muted">
        Esqueceu a senha? Fale com o administrador da plataforma para redefini-la.
      </p>
    </form>
  );
}

export function AccessRequestPanel() {
  const steps = [
    { icon: KeyRound, text: "Suas credenciais são geradas pelo administrador da plataforma." },
    { icon: ShieldCheck, text: "O acesso é individual e protegido por sessão com verificação CSRF." },
  ];

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col items-start gap-2">
        <p className="eyebrow">Acesso sob convite</p>
        <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">Solicite seu acesso</h1>
        <p className="text-sm text-muted-foreground">
          A Luminn é um ambiente privado de estudos. Não há cadastro aberto: as contas são criadas pelo
          administrador da plataforma.
        </p>
      </div>

      <ul className="grid gap-3">
        {steps.map(({ icon: Icon, text }) => (
          <li
            key={text}
            className="flex items-start gap-3 rounded-xl border border-surface-border bg-surface/60 p-4"
          >
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-brand-300" aria-hidden="true" />
            <span className="text-sm leading-relaxed text-ink-muted">{text}</span>
          </li>
        ))}
      </ul>

      <p className="text-xs leading-relaxed text-ink-muted">
        Já recebeu suas credenciais? Volte para a tela de entrada e informe seu e-mail ou usuário e senha.
      </p>
    </div>
  );
}
