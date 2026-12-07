import { prisma } from "../src/lib/db";
import { slugify } from "../src/lib/validation";

/**
 * Taxonomia inicial do banco de questões.
 *
 * Regras deste arquivo:
 * - instituições são dados factuais (siglas oficiais), nunca inferidos;
 * - matérias reaproveitam `Subject` — as já existentes não são renomeadas;
 * - assuntos/subassuntos são uma árvore em `QuestionTopic`, com slugs
 *   determinísticos para permitir reexecutar o seed sem duplicatas;
 * - nada aqui cria questões, enunciados ou gabaritos.
 */

type TopicSeed = { name: string; children?: readonly string[] };
type SubjectSeed = {
  name: string;
  slug: string;
  icon: string;
  accent: string;
  topics: readonly TopicSeed[];
};

const institutions = [
  { name: "ENEM", slug: "enem" },
  { name: "UNESP", slug: "unesp" },
  { name: "FUVEST", slug: "fuvest" },
  { name: "UNICAMP", slug: "unicamp" },
  { name: "UERJ", slug: "uerj" },
  { name: "UNIFESP", slug: "unifesp" },
] as const;

export const questionBankSubjects: readonly SubjectSeed[] = [
  {
    name: "Física",
    slug: "fisica",
    icon: "Atom",
    accent: "#8b70ff",
    topics: [
      { name: "Cinemática", children: ["Movimento uniforme", "Movimento uniformemente acelerado", "Movimento circular"] },
      { name: "Dinâmica", children: ["Leis de Newton", "Forças e atrito", "Corpos em equilíbrio"] },
      { name: "Trabalho e energia", children: ["Trabalho de uma força", "Energia cinética e potencial", "Conservação de energia"] },
      { name: "Momento e colisões", children: ["Impulso e momento", "Colisões elásticas e inelásticas"] },
      { name: "Hidrostática e hidrodinâmica", children: ["Pressão e empuxo", "Escoamento de fluidos"] },
      { name: "Termodinâmica", children: ["Temperatura e calor", "Leis da termodinâmica", "Gases ideais"] },
      { name: "Ondas e acústica", children: ["Ondas mecânicas", "Som e audição"] },
      { name: "Óptica", children: ["Reflexão e refração", "Espelhos e lentes"] },
      { name: "Eletromagnetismo", children: ["Eletrostática", "Circuitos elétricos", "Campo magnético", "Indução eletromagnética"] },
      { name: "Física moderna", children: ["Efeito fotoelétrico", "Modelos atômicos", "Radioatividade"] },
    ],
  },
  {
    name: "Química",
    slug: "quimica",
    icon: "FlaskConical",
    accent: "#22d3ee",
    topics: [
      { name: "Atomística", children: ["Modelos atômicos", "Configuração eletrônica", "Números quânticos"] },
      { name: "Tabela periódica", children: ["Propriedades periódicas", "Classificação dos elementos"] },
      { name: "Ligação química", children: ["Ligações iônica, covalente e metálica", "Geometria molecular", "Polaridade"] },
      { name: "Estequiometria", children: ["Balanceamento de equações", "Cálculos estequiométricos", "Rendimento e pureza"] },
      { name: "Soluções", children: ["Concentração", "Solubilidade", "Coloides e misturas"] },
      { name: "Termoquímica e equilíbrio", children: ["Entalpia", "Entropia e energia livre", "Equilíbrio químico"] },
      { name: "Cinética química", children: ["Velocidade de reação", "Catalisadores e fatores cinéticos"] },
      { name: "Química orgânica", children: ["Hidrocarbonetos", "Funções orgânicas", "Isomeria", "Polímeros"] },
      { name: "Eletroquímica", children: ["Reações de oxirredução", "Pilhas e eletrólise"] },
      { name: "Radioatividade", children: ["Decaimento nuclear", "Meia-vida e datação"] },
    ],
  },
  {
    name: "Biologia",
    slug: "biologia",
    icon: "Dna",
    accent: "#4ade80",
    topics: [
      { name: "Citologia", children: ["Estrutura da célula", "Transporte através da membrana", "Organelas e suas funções"] },
      { name: "Metabolismo energético", children: ["Fotossíntese", "Respiração celular", "Fermentação"] },
      { name: "Genética", children: ["Mendelismo", "Hereditariedade e cromossomos", "Mutação e recombinação", "Engenharia genética"] },
      { name: "Evolução", children: ["Teoria da evolução", "Seleção natural", "Evidências da evolução"] },
      { name: "Ecologia", children: ["Cadeias e teias alimentares", "Ciclos biogeoquímicos", "Impactos ambientais"] },
      { name: "Fisiologia humana", children: ["Sistema digestório e nutrição", "Sistema respiratório e circulatório", "Sistema nervoso e endócrino"] },
      { name: "Botânica", children: ["Órgãos das plantas", "Fisiologia vegetal"] },
      { name: "Reprodução e desenvolvimento", children: ["Meiose e gametogênese", "Ciclo reprodutivo humano", "Embriologia"] },
      { name: "Imunologia e saúde", children: ["Defesas do organismo", "Vacinas e imunidade", "Doenças infecciosas"] },
      { name: "Biodiversidade e classificação", children: ["Reinos e domínios", "Sistemática taxonômica"] },
    ],
  },
  {
    name: "Matemática",
    slug: "matematica",
    icon: "Sigma",
    accent: "#38bdf8",
    topics: [
      { name: "Aritmética e proporção", children: ["Porcentagem e juros", "Razão e proporção", "Regra de três"] },
      { name: "Álgebra", children: ["Equações e inequações", "Sistemas de equações", "Produtos notáveis e fatoração"] },
      { name: "Funções", children: ["Função do primeiro grau", "Função quadrática", "Função exponencial", "Função logarítmica"] },
      { name: "Geometria plana", children: ["Triângulos e congruência", "Círculo e circunferência", "Áreas e perímetros"] },
      { name: "Geometria espacial", children: ["Poliedros", "Corpos de rotação", "Volume e área superficial"] },
      { name: "Trigonometria", children: ["Razões trigonométricas", "Círculo unitário e identidades", "Lei dos senos e dos cossenos"] },
      { name: "Sequências e séries", children: ["Progressão aritmética", "Progressão geométrica"] },
      { name: "Análise combinatória", children: ["Princípio multiplicativo", "Permutação e combinação", "Binômio de Newton"] },
      { name: "Probabilidade e estatística", children: ["Probabilidade simples e condicional", "Medidas de tendência central", "Gráficos e dispersão"] },
      { name: "Matrizes e determinantes", children: ["Operações com matrizes", "Determinantes e sistemas lineares"] },
      { name: "Cálculo diferencial e integral", children: ["Limites e continuidade", "Derivadas e aplicações", "Integrais e aplicações"] },
    ],
  },
  {
    name: "História",
    slug: "historia",
    icon: "Landmark",
    accent: "#fbbf24",
    topics: [
      { name: "Brasil colonial", children: ["Descobrimento e colonização", "Economia açucareira e mineradora", "Sociedade colonial"] },
      { name: "Independência e Império", children: ["Independência do Brasil", "Primeiro reinado e regência", "Segundo reinado e abolição"] },
      { name: "República e século XX", children: ["Proclamação da República", "República Velha", "Revolução de 1930 e Estado Novo", "Ditadura militar", "Redemocratização"] },
      { name: "História geral antiga e medieval", children: ["Civilizações antigas", "Grécia e Roma", "Feudalismo e Idade Média"] },
      { name: "Idade Moderna", children: ["Renascimento", "Reforma religiosa", "Absolutismo e Iluminismo", "Revoluções burguesas"] },
      { name: "Mundo contemporâneo", children: ["Revolução Industrial", "Primeira e Segunda Guerras Mundiais", "Guerra Fria", "Globalização"] },
      { name: "Brasil contemporâneo", children: ["Política e economia recentes", "Constituição de 1988", "Movimentos sociais no Brasil"] },
    ],
  },
  {
    name: "Linguagens",
    slug: "linguagens",
    icon: "Languages",
    accent: "#60a5fa",
    topics: [
      { name: "Interpretação de texto", children: ["Ideia principal e secundária", "Inferência e implícitos", "Intenção comunicativa e público-alvo", "Gêneros textuais"] },
      { name: "Funções da linguagem", children: ["Função referencial", "Função conativa", "Função poética", "Função metalinguística", "Função fática e emotiva"] },
      { name: "Figuras de linguagem", children: ["Metáfora e metonímia", "Ironia e hipérbole", "Personificação e comparação", "Antítese e paradoxo"] },
      { name: "Variação linguística", children: ["Norma padrão e variedades", "Variação regional e social", "Preconceito linguístico"] },
      { name: "Texto e discurso", children: ["Coesão e coerência", "Progressão temática", "Argumentação e ponto de vista", "Publicidade e crítica social"] },
      { name: "Literatura e movimentos", children: ["Romantismo e realismo", "Modernismo brasileiro", "Vanguardas artísticas", "Literatura contemporânea"] },
      { name: "Arte e cultura", children: ["Movimentos artísticos", "Patrimônio cultural", "Indústria cultural e mídia"] },
    ],
  },
  {
    name: "Redação",
    slug: "redacao",
    icon: "PenLine",
    accent: "#fb923c",
    topics: [
      { name: "Estrutura dissertativa", children: ["Introdução e contextualização", "Desenvolvimento e argumentação", "Conclusão e proposta de intervenção"] },
      { name: "Competências do ENEM", children: ["Domínio da norma padrão", "Compreensão do tema", "Seleção de argumentos", "Coesão e coerência", "Proposta de intervenção"] },
      { name: "Argumentação", children: ["Tese e posicionamento", "Repertório sociocultural", "Contra-argumento", "Falácias e generalizações"] },
      { name: "Coesão e coerência", children: ["Conectivos e transições", "Referenciação", "Progressão textual"] },
      { name: "Norma padrão", children: ["Pontuação", "Concordância e regência", "Ortografia e acentuação", "Erros comuns"] },
      { name: "Gêneros e temas", children: ["Redação escolar", "Artigo de opinião", "Carta argumentativa", "Temas sociais e contemporâneos"] },
    ],
  },
  {
    name: "Cálculo",
    slug: "calculo",
    icon: "FunctionSquare",
    accent: "#818cf8",
    topics: [
      {
        name: "Limites e continuidade",
        children: ["Noção intuitiva de limite", "Propriedades operatórias dos limites", "Limites laterais e existência", "Limites infinitos e no infinito", "Continuidade de funções"],
      },
      {
        name: "Derivadas",
        children: ["Definição e interpretação geométrica", "Regras de derivação", "Regra da cadeia", "Derivadas de funções trigonométricas, exponenciais e logarítmicas", "Derivação implícita"],
      },
      {
        name: "Aplicações de derivadas",
        children: ["Taxas de variação e taxas relacionadas", "Máximos e mínimos", "Concavidade e pontos de inflexão", "Otimização", "Regra de L'Hôpital"],
      },
      {
        name: "Integrais",
        children: ["Primitivas e integral indefinida", "Integral definida e somas de Riemann", "Teorema fundamental do cálculo", "Técnicas de integração", "Integração por substituição e por partes"],
      },
      {
        name: "Aplicações de integrais",
        children: ["Área entre curvas", "Volume de sólidos de revolução", "Comprimento de arco", "Trabalho e valor médio"],
      },
      {
        name: "Sequências e séries",
        children: ["Sequências numéricas e convergência", "Séries numéricas", "Critérios de convergência", "Séries de potências e Taylor"],
      },
    ],
  },
];

/** Cria o que falta e nunca renomeia matérias ou tópicos já personalizados. */
export async function seedQuestionBankTaxonomy() {
  for (const institution of institutions) {
    await prisma.institution.upsert({
      where: { slug: institution.slug },
      create: { name: institution.name, slug: institution.slug, active: true },
      update: { active: true },
    });
  }

  let topics = 0;

  for (const subjectSeed of questionBankSubjects) {
    let subject = await prisma.subject.findUnique({ where: { slug: subjectSeed.slug } });
    if (!subject) {
      subject = await prisma.subject.create({
        data: {
          name: subjectSeed.name,
          slug: subjectSeed.slug,
          description: `Questões de ${subjectSeed.name} de provas oficiais.`,
          icon: subjectSeed.icon,
          accent: subjectSeed.accent,
          sortOrder: 100 + questionBankSubjects.indexOf(subjectSeed),
        },
      });
    }

    for (const [topicIndex, topicSeed] of subjectSeed.topics.entries()) {
      const topicSlug = slugify(topicSeed.name);
      const topic = await prisma.questionTopic.upsert({
        where: { subjectId_slug: { subjectId: subject.id, slug: topicSlug } },
        create: {
          subjectId: subject.id,
          parentId: null,
          name: topicSeed.name,
          slug: topicSlug,
          sortOrder: topicIndex,
        },
        update: { name: topicSeed.name, parentId: null, sortOrder: topicIndex },
      });
      topics += 1;

      for (const [childIndex, childName] of (topicSeed.children ?? []).entries()) {
        const childSlug = `${topicSlug}--${slugify(childName)}`;
        await prisma.questionTopic.upsert({
          where: { subjectId_slug: { subjectId: subject.id, slug: childSlug } },
          create: {
            subjectId: subject.id,
            parentId: topic.id,
            name: childName,
            slug: childSlug,
            sortOrder: childIndex,
          },
          update: { name: childName, parentId: topic.id, sortOrder: childIndex },
        });
        topics += 1;
      }
    }
  }

  console.log(
    `Taxonomia do banco de questões verificada: ${institutions.length} instituições, ` +
      `${questionBankSubjects.length} matérias, ${topics} assuntos/subassuntos.`,
  );
}
