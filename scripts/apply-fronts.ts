import { PrismaClient } from "@prisma/client";

/**
 * Aplica o modelo universal de frentes (F1 → F2 → F3) às matérias que ainda
 * estavam todas em F1. A ordem de cada lista define o `sortOrder` dentro da
 * frente (básico → avançado).
 *
 * Uso:
 *   npm run db:fronts           # aplica
 *   npm run db:fronts -- --dry-run
 */

const prisma = new PrismaClient();

type FrontCode = "F1" | "F2" | "F3";

const PLAN: Record<string, Record<FrontCode, string[]>> = {
  biologia: {
    F1: ["CITOLOGIA E MOLÉCULAS DA VIDA", "METABOLISMO ENERGÉTICO"],
    F2: ["EVOLUÇÃO E CLASSIFICAÇÃO DOS SERES VIVOS", "GENÉTICA", "BOTÂNICA"],
    F3: ["FISIOLOGIA HUMANA", "DOENÇAS", "ECOLOGIA E PROBLEMAS AMBIENTAIS"],
  },
  quimica: {
    F1: [
      "PROPRIEDADES DA MATÉRIA",
      "PROCESSOS DE SEPARAÇÃO DE MISTURAS",
      "ATOMÍSTICA",
      "TABELA PERIÓDICA E SUAS PROPRIEDADES",
      "LIGAÇÕES QUÍMICAS, PROPRIEDADES DOS COMPOSTOS E POLARIDADE",
    ],
    F2: ["QUÍMICA INORGÂNICA", "ESTEQUIOMETRIA", "REAÇÕES QUÍMICAS", "FÍSICO-QUÍMICA"],
    F3: ["QUÍMICA ORGÂNICA", "RADIOATIVIDADE", "REVISÃO AVANÇADA DE QUÍMICA"],
  },
  historia: {
    F1: ["HISTÓRIA DO BRASIL I", "HISTÓRIA DO BRASIL II"],
    F2: ["SÉCULO XX NA EUROPA"],
    F3: ["AULAS DE REVISÃO MÉTODO ASSAAD (ARMA)"],
  },
  linguagens: {
    F1: ["FUNÇÕES DA LINGUAGEM", "FIGURAS DE LINGUAGEM", "PROGRESSÃO TEMÁTICA E ORGANIZAÇÃO TEXTUAL", "AULAS ANTIGAS (RAIZ)"],
    F2: [
      "CAMPANHAS PUBLICITÁRIAS, ANÚNCIOS E INFLUÊNCIA MIDIÁTICA",
      "CRÍTICA SOCIAL, CULTURAL E ARTÍSTICA",
      "MOVIMENTOS ARTÍSTICOS E LITERÁRIOS",
    ],
    F3: ["SEMANA LINGUAGENS ENEM"],
  },
  redacao: {
    F1: ["NOVO MAGNÍFICO CURSO DE REDAÇÃO: BASE E FUNDAMENTOS"],
    F2: ["CURSO RÁPIDO DE REDAÇÃO (MILLA BORGES)"],
    F3: ["CURSO DE REDAÇÃO (TURMAS ANTERIORES)"],
  },
};

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  let updated = 0;
  let missing = 0;
  let unplanned = 0;

  for (const [slug, fronts] of Object.entries(PLAN)) {
    const subject = await prisma.subject.findUnique({ where: { slug }, include: { modules: true } });
    if (!subject) {
      console.warn(`[${slug}] matéria não encontrada`);
      missing += 1;
      continue;
    }

    const modulesByName = new Map(subject.modules.map((module) => [module.name, module]));
    const planned = new Set<string>();

    for (const code of ["F1", "F2", "F3"] as const) {
      const names = fronts[code];
      for (let sortOrder = 0; sortOrder < names.length; sortOrder += 1) {
        const name = names[sortOrder]!;
        const module = modulesByName.get(name);
        if (!module) {
          console.warn(`[${slug}] módulo não encontrado: ${name}`);
          missing += 1;
          continue;
        }

        planned.add(name);
        if (module.front === code && module.sortOrder === sortOrder) continue;

        console.log(`${dryRun ? "would update" : "update"} ${slug} :: ${name} → ${code} (${sortOrder})`);
        if (!dryRun) {
          await prisma.module.update({ where: { id: module.id }, data: { front: code, sortOrder } });
        }
        updated += 1;
      }
    }

    for (const module of subject.modules) {
      if (planned.has(module.name)) continue;
      unplanned += 1;
      console.warn(`[${slug}] módulo fora do plano: ${module.name} (mantido em ${module.front})`);
    }
  }

  console.log(
    `${dryRun ? "dry-run" : "concluído"}: ${updated} atualização(ões), ${missing} ausente(s), ${unplanned} fora do plano`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
