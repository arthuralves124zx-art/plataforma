import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { AccessRequestPanel, LoginForm } from "@/components/login-form";
import { AuthUI } from "@/components/ui/auth-ui";

export const metadata = { title: "Entrar" };

export default async function LoginPage() {
  if (await currentUser()) redirect("/dashboard");

  return (
    <main>
      <AuthUI signInForm={<LoginForm />} signUpForm={<AccessRequestPanel />} />
    </main>
  );
}
