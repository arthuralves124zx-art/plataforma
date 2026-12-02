"use client";

import * as React from "react";
import { useId, useState } from "react";
import { Slot } from "@radix-ui/react-slot";
import * as LabelPrimitive from "@radix-ui/react-label";
import { cva, type VariantProps } from "class-variance-authority";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { Logo } from "@/components/logo";
import { Typewriter } from "./typewriter-text";

const labelVariants = cva(
  "text-xs font-semibold uppercase tracking-wider leading-none text-ink-muted peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
);

export const Label = React.forwardRef<
  React.ElementRef<typeof LabelPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof LabelPrimitive.Root> & VariantProps<typeof labelVariants>
>(({ className, ...props }, ref) => (
  <LabelPrimitive.Root ref={ref} className={cn(labelVariants(), className)} {...props} />
));
Label.displayName = LabelPrimitive.Root.displayName;

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 active:scale-[.98] [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-brand-gradient text-white shadow-[0_8px_30px_-12px_rgba(139,112,255,.9)] hover:brightness-110",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline:
          "border border-surface-border bg-surface/70 text-ink hover:border-brand-500/40 hover:text-white",
        secondary: "bg-secondary text-secondary-foreground hover:bg-surface-hover",
        ghost: "text-ink-muted hover:bg-white/5 hover:text-ink",
        link: "text-brand-200 underline-offset-4 hover:underline",
      },
      size: {
        default: "px-4 py-2.5",
        sm: "px-3 py-2 text-xs",
        lg: "px-5 py-3",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, children, disabled, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size }), className)}
        ref={ref}
        disabled={disabled || loading}
        {...props}
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin" />}
        {children}
      </Comp>
    );
  },
);
Button.displayName = "Button";

export const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      className={cn(
        "flex h-11 w-full rounded-xl border border-surface-border bg-canvas/70 px-4 py-3 text-sm text-ink shadow-sm shadow-black/5 outline-none transition placeholder:text-ink-faint focus:border-brand-500/70 focus:ring-4 focus:ring-brand-500/10 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      ref={ref}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export interface PasswordInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
}

export const PasswordInput = React.forwardRef<HTMLInputElement, PasswordInputProps>(
  ({ className, label, ...props }, ref) => {
    const id = useId();
    const [showPassword, setShowPassword] = useState(false);
    return (
      <div className="grid w-full items-center gap-2">
        {label && <Label htmlFor={id}>{label}</Label>}
        <div className="relative">
          <Input
            id={id}
            type={showPassword ? "text" : "password"}
            className={cn("pe-11", className)}
            ref={ref}
            {...props}
          />
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            className="absolute inset-y-0 end-0 flex h-full w-11 items-center justify-center rounded-e-xl text-ink-muted transition-colors hover:text-ink focus-visible:text-ink focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
            aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
          >
            {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
          </button>
        </div>
      </div>
    );
  },
);
PasswordInput.displayName = "PasswordInput";

export interface AuthPanelContent {
  image?: {
    src: string;
    alt: string;
  };
  quote?: {
    text: string;
    author: string;
  };
}

export interface AuthUIProps {
  /** Formulário exibido no modo "entrar". */
  signInForm: React.ReactNode;
  /** Conteúdo exibido no modo alternativo (ex.: solicitação de acesso). */
  signUpForm: React.ReactNode;
  signInContent?: AuthPanelContent;
  signUpContent?: AuthPanelContent;
  footerNote?: React.ReactNode;
}

const defaultSignInContent: Required<AuthPanelContent> = {
  image: {
    src: "/auth/study-signin.jpg",
    alt: "Estantes de uma biblioteca com iluminação aconchegante",
  },
  quote: {
    text: "Bem-vindo de volta. O estudo continua de onde você parou.",
    author: "Equipe Luminn",
  },
};

const defaultSignUpContent: Required<AuthPanelContent> = {
  image: {
    src: "/auth/study-signup.jpg",
    alt: "Corredor de biblioteca com livros organizados nas estantes",
  },
  quote: {
    text: "Todo capítulo novo começa com uma primeira página.",
    author: "Equipe Luminn",
  },
};

function AuthFormContainer({
  isSignIn,
  onToggle,
  children,
  footerNote,
}: {
  isSignIn: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  footerNote?: React.ReactNode;
}) {
  return (
    <div className="mx-auto grid w-full max-w-[400px] gap-6">
      <div key={isSignIn ? "sign-in" : "sign-up"} className="animate-fade-up">
        {children}
      </div>

      <div className="text-center text-sm text-ink-muted">
        {isSignIn ? "Primeiro acesso?" : "Já tem uma conta?"}{" "}
        <Button variant="link" className="px-1" onClick={onToggle}>
          {isSignIn ? "Solicitar acesso" : "Entrar"}
        </Button>
      </div>

      <div className="relative text-center text-sm text-ink-muted after:absolute after:inset-0 after:top-1/2 after:z-0 after:flex after:items-center after:border-t after:border-surface-border">
        <span className="relative z-10 bg-canvas px-2">Acesso restrito</span>
      </div>

      {footerNote && (
        <p className="text-center text-xs leading-relaxed text-ink-muted">{footerNote}</p>
      )}
    </div>
  );
}

export function AuthUI({
  signInForm,
  signUpForm,
  signInContent = {},
  signUpContent = {},
  footerNote = "Contas são criadas pelo administrador da plataforma.",
}: AuthUIProps) {
  const [isSignIn, setIsSignIn] = useState(true);

  const finalSignInContent = {
    image: { ...defaultSignInContent.image, ...signInContent.image },
    quote: { ...defaultSignInContent.quote, ...signInContent.quote },
  };
  const finalSignUpContent = {
    image: { ...defaultSignUpContent.image, ...signUpContent.image },
    quote: { ...defaultSignUpContent.quote, ...signUpContent.quote },
  };

  const currentContent = isSignIn ? finalSignInContent : finalSignUpContent;

  return (
    <div className="relative w-full overflow-hidden bg-canvas md:grid md:min-h-svh md:grid-cols-2">
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute -left-40 -top-40 h-[36rem] w-[36rem] rounded-full bg-brand-600/20 blur-[130px]" />
        <div className="absolute -right-32 top-1/3 h-[24rem] w-[24rem] rounded-full bg-aqua-500/10 blur-[140px]" />
      </div>

      <style>{`
        input[type="password"]::-ms-reveal,
        input[type="password"]::-ms-clear {
          display: none;
        }
      `}</style>

      <section className="relative flex min-h-svh flex-col p-6 sm:p-8 lg:p-10">
        <header className="flex items-center justify-between">
          <Logo />
          <span className="hidden text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted sm:block">
            Área privada
          </span>
        </header>

        <div className="flex flex-1 items-center justify-center py-10">
          <AuthFormContainer isSignIn={isSignIn} onToggle={() => setIsSignIn((prev) => !prev)} footerNote={footerNote}>
            {isSignIn ? signInForm : signUpForm}
          </AuthFormContainer>
        </div>

        <footer className="text-[11px] text-ink-muted">
          © {new Date().getFullYear()} Luminn · ambiente de estudo
        </footer>
      </section>

      <aside
        className="relative hidden bg-cover bg-center md:block"
        style={{ backgroundImage: `url(${currentContent.image.src})` }}
      >
        <span className="sr-only">{currentContent.image.alt}</span>
        <div className="absolute inset-0 bg-gradient-to-t from-canvas via-canvas/60 to-canvas/10" aria-hidden="true" />
        <div className="absolute inset-0 bg-brand-900/20 mix-blend-multiply" aria-hidden="true" />

        <div className="relative z-10 flex h-full flex-col justify-between p-10">
          <div className="flex items-center gap-2">
            <span className="h-1 w-10 rounded-full bg-brand-400" />
            <span className="h-1 w-4 rounded-full bg-white/20" />
            <span className="h-1 w-4 rounded-full bg-white/20" />
          </div>

          <div className="max-w-md">
            <blockquote className="space-y-3">
              <p className="font-display text-2xl font-semibold leading-snug text-white">
                “<Typewriter key={currentContent.quote.text} text={currentContent.quote.text} speed={45} />”
              </p>
              <cite className="block text-sm font-light text-ink-muted not-italic">
                — {currentContent.quote.author}
              </cite>
            </blockquote>

            <div className="mt-8 grid grid-cols-3 gap-3">
              {[
                { label: "Aulas organizadas", tone: "brand" as const },
                { label: "Sem distrações", tone: "brand" as const },
                { label: "Progresso salvo", tone: "aqua" as const },
              ].map((item) => (
                <div
                  key={item.label}
                  className={cn(
                    "rounded-xl border p-3",
                    item.tone === "aqua"
                      ? "border-aqua-400/20 bg-aqua-400/5"
                      : "border-brand-500/20 bg-brand-500/5",
                  )}
                >
                  <div className={cn("mb-2 h-1.5 w-8 rounded-full", item.tone === "aqua" ? "bg-aqua-400" : "bg-brand-400")} />
                  <p className="text-xs font-medium text-ink-muted">{item.label}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
