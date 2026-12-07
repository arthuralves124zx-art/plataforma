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
    sortOrder: 0,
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
    sortOrder: 1,
    modules: [
      ["Polinômios", "Operações, fatoração, raízes e grafos."],
      ["Álgebra", "Equações, inequações, funções e estruturas."],
      ["Geometria", "Figuras planas, espaciais e teoremas clássicos."],
      ["Trigonometria", "Círculo unitário, identidades e aplicações."],
      ["Cálculo", "Limites, derivadas e integrais."],
    ],
  },
  {
    name: "Cálculo",
    slug: "calculo",
    description: "Limites, derivadas, integrais e aplicações para modelar variação e acumulação.",
    icon: "FunctionSquare",
    accent: "#818cf8",
    sortOrder: 7,
    modules: [
      ["Limites e Continuidade", "Noção de limite, propriedades e continuidade de funções."],
      ["Derivadas", "Definição, regras de derivação e interpretação geométrica."],
      ["Aplicações de Derivadas", "Otimização, taxas relacionadas e análise de funções."],
      ["Integrais", "Primitivas, integral definida e técnicas de integração."],
      ["Aplicações de Integrais", "Áreas, volumes e problemas de acumulação."],
    ],
  },
] as const;

async function main() {
  for (const subject of catalog) {
    const record = await prisma.subject.upsert({
      where: { slug: subject.slug },
      create: {
        name: subject.name,
        slug: subject.slug,
        description: subject.description,
        icon: subject.icon,
        accent: subject.accent,
        sortOrder: subject.sortOrder,
      },
      update: {
        name: subject.name,
        description: subject.description,
        icon: subject.icon,
        accent: subject.accent,
        sortOrder: subject.sortOrder,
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
  console.log(`Catálogo inicial criado/verificado: ${catalog.length} matérias, ${catalog.reduce((n, s) => n + s.modules.length, 0)} módulos.`);
  await seedQuestionBankTaxonomy();
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
