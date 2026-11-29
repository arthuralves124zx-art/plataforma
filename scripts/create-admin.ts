import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/passwords";

/**
 * Cria o primeiro administrador. Nunca existe senha padrão no código.
 * Uso: ADMIN_EMAIL=voce@exemplo.com ADMIN_PASSWORD=senhaForte123 npm run admin:create
 */
async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim() || "Administrador";
  if (!email || !password || password.length < 10) {
    console.error("Defina ADMIN_EMAIL e ADMIN_PASSWORD (mínimo 10 caracteres) antes de executar.");
    console.error("Exemplo: ADMIN_EMAIL=admin@exemplo.com ADMIN_PASSWORD='umaSenhaBemForte' npm run admin:create");
    process.exitCode = 1;
    return;
  }
  const passwordHash = await hashPassword(password);
  const user = await prisma.user.upsert({
    where: { email },
    create: { name, email, passwordHash, role: "ADMIN" },
    update: { passwordHash, role: "ADMIN", name },
  });
  console.log(`Administrador ${user.email} pronto (id: ${user.id}).`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
