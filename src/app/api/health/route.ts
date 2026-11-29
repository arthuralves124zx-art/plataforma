import { prisma } from "@/lib/db";
import { json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Endpoint público somente para o healthcheck do Docker — não expõe dados. */
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return json({ ok: true }, 200, { "Cache-Control": "no-store" });
  } catch {
    return json({ ok: false }, 503, { "Cache-Control": "no-store" });
  }
}
