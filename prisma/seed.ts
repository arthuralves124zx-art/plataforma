import { prisma } from "../src/lib/db";
import { slugify } from "../src/lib/validation";
import { seedQuestionBankTaxonomy } from "./question-taxonomy";

const catalog = [
  {
    name: "Física",
    slug: "fisica",
    description: "Das leis clássicas ao mundo quântico: uma jornada pela compreensão da natureza.",
    icon: "Atom",
    accent: "#8b70ff",
    modules: [
      ["Física Quântica", "Dualidade onda-partícula, estados e medição."],
      ["Mecânica Clássica", "Cinemática, dinâmica, energia e momento."],
      ["Eletromagnetismo", "Campos elétricos e magnéticos, circuitos e ondas."],
      ["Termodinâmica", "Leis da termodinâmica, entropia e processos."],
      ["Óptica", "Reflexão, refração, interferência e difração."],
    ],
  },
  {
    name: "Matemática",
    slug: "matematica",
    description: "Ferramentas para pensar com precisão: da álgebra ao cálculo.",
    icon: "Sigma",
    accent: "#22d3ee",
    modules: [
      ["Polinômios", "Operações, fatoração, raízes e grafos."],
      ["Álgebra", "Equações, inequações, funções e estruturas."],
      ["Geometria", "Figuras planas, espaciais e teoremas clássicos."],
      ["Trigonometria", "Círculo unitário, identidades e aplicações."],
      ["Cálculo", "Limites, derivadas e integrais."],
    ],
  },
] as const;

async function main() {
  for (const [subjectIndex, subject] of catalog.entries()) {
    const record = await prisma.subject.upsert({
      where: { slug: subject.slug },
      create: {
        name: subject.name,
        slug: subject.slug,
        description: subject.description,
        icon: subject.icon,
        accent: subject.accent,
        sortOrder: subjectIndex,
      },
      update: {
        name: subject.name,
        description: subject.description,
        icon: subject.icon,
        accent: subject.accent,
        sortOrder: subjectIndex,
      },
    });
    for (const [moduleIndex, [name, description]] of subject.modules.entries()) {
      const slug = slugify(name);
      await prisma.module.upsert({
        where: { subjectId_slug: { subjectId: record.id, slug } },
        create: { subjectId: record.id, name, slug, description, sortOrder: moduleIndex, accent: subject.accent },
        update: { name, description, sortOrder: moduleIndex },
      });
    }
  }
  console.log("Catálogo inicial criado/verificado: 2 matérias, 10 módulos.");
  await seedQuestionBankTaxonomy();
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
