import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { listFavorites } from "@/lib/study-hub/store";
import { FavoritesView } from "@/components/study-hub/favorites-view";

export const metadata = { title: "Favoritos · Central de Estudos" };
export const dynamic = "force-dynamic";

export default async function FavoritesPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const favorites = await listFavorites(user.id);
  return <FavoritesView initialFavorites={favorites} />;
}
