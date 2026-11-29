import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { LoginForm } from "@/components/login-form";
import { Logo } from "@/components/logo";

export const metadata = { title: "Entrar" };

export default async function LoginPage() {
  if (await currentUser()) redirect("/dashboard");
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-10">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -left-40 -top-40 h-[36rem] w-[36rem] rounded-full bg-brand-600/20 blur-[130px]" />
        <div className="absolute -bottom-52 -right-32 h-[34rem] w-[34rem] rounded-full bg-aqua-500/10 blur-[140px]" />
      </div>
      <div className="relative grid w-full max-w-5xl overflow-hidden rounded-[28px] border border-surface-border bg-surface/60 shadow-2xl backdrop-blur-xl lg:grid-cols-2">
        <section className="relative hidden flex-col justify-between overflow-hidden border-r border-surface-border bg-[#0b0d14] p-10 lg:flex">
          <div className="absolute inset-0 opacity-60" style={{ backgroundImage: "radial-gradient(circle at 30% 20%, rgba(139,112,255,.28), transparent 45%), radial-gradient(circle at 80% 80%, rgba(34,211,238,.14), transparent 40%)" }} />
          <div className="relative"><Logo /></div>
          <div className="relative my-14">
            <div className="mb-8 flex gap-2">
              <span className="h-1 w-10 rounded-full bg-brand-400" />
              <span className="h-1 w-4 rounded-full bg-white/20" />
              <span className="h-1 w-4 rounded-full bg-white/20" />
            </div>
            <h1 className="font-display text-4xl font-extrabold leading-[1.15] tracking-tight text-white">
              Seu conhecimento,<br />
              <span className="bg-brand-gradient bg-clip-text text-transparent">em um só lugar.</span>
            </h1>
            <p className="mt-5 max-w-sm text-sm leading-relaxed text-ink-muted">
              Aulas organizadas, reprodução sem distrações e progresso que acompanha você em cada dispositivo.
            </p>
            <div className="mt-10 grid grid-cols-3 gap-3">
              {["Física", "Matemática", "Mais"].map((label, i) => (
                <div key={label} className={`rounded-xl border p-3 ${i === 2 ? "border-aqua-400/20 bg-aqua-400/5" : "border-brand-500/20 bg-brand-500/5"}`}>
                  <div className={`mb-2 h-1.5 w-8 rounded-full ${i === 2 ? "bg-aqua-400" : "bg-brand-400"}`} />
                  <p className="text-xs font-medium text-ink-muted">{label}</p>
                </div>
              ))}
            </div>
          </div>
          <p className="relative text-[11px] text-ink-faint">Acesso privado · ambiente de estudo</p>
        </section>
        <section className="flex items-center justify-center p-8 sm:p-12">
          <div className="w-full max-w-sm"><LoginForm /></div>
        </section>
      </div>
    </main>
  );
}
