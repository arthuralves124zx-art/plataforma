import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";

/** A raiz não é uma página de conteúdo: apenas direciona para o fluxo correto. */
export default async function HomePage() {
  const user = await currentUser();
  redirect(user ? "/dashboard" : "/login");
}
