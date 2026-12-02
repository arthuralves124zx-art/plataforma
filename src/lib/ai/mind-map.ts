import {
  normalizeKey,
  slugId,
  type MindMapCrossLink,
  type MindMapNode,
  type StudyConcept,
  type StudyFormula,
  type StudyMindMap,
  type SummaryTopic,
} from "./material-schema";

const MAX_NODES = 120;
const MAX_CROSS_LINKS = 32;

type Builder = {
  count: number;
  nodesByRef: Map<string, string>;
  nodesByKey: Map<string, string>;
};

function canAdd(builder: Builder): boolean {
  return builder.count < MAX_NODES;
}

function register(builder: Builder, node: MindMapNode): MindMapNode {
  builder.count += 1;
  if (node.ref) builder.nodesByRef.set(`${node.ref.type}:${node.ref.id}`, node.id);
  const key = normalizeKey(node.label);
  if (key && !builder.nodesByKey.has(key)) builder.nodesByKey.set(key, node.id);
  return node;
}

function sectionNode(
  builder: Builder,
  parent: SummaryTopic,
  label: string,
  children: string[],
): MindMapNode | null {
  if (!children.length || !canAdd(builder)) return null;
  const id = slugId("mm", `${parent.id}-${label}`, builder.count);
  return register(builder, {
    id,
    label,
    detail: "",
    kind: "detail",
    ref: null,
    time: parent.time,
    children: children
      .slice(0, 6)
      .filter((text) => canAdd(builder))
      .map((text, index) =>
        register(builder, {
          id: `${id}-${index}`,
          label: text.length > 90 ? `${text.slice(0, 87)}…` : text,
          detail: text,
          kind: "detail",
          ref: null,
          time: parent.time,
          children: [],
        }),
      ),
  });
}

function topicNode(builder: Builder, topic: SummaryTopic): MindMapNode {
  const children: MindMapNode[] = [];

  const characteristics = sectionNode(builder, topic, "Características", topic.characteristics);
  if (characteristics) children.push(characteristics);

  const classifications = sectionNode(builder, topic, "Classificações", topic.classifications);
  if (classifications) children.push(classifications);

  const rules = sectionNode(builder, topic, "Regras", topic.rules);
  if (rules) children.push(rules);

  const examples = sectionNode(
    builder,
    topic,
    "Exemplos da aula",
    topic.examples.map((example) => example.description),
  );
  if (examples) children.push(examples);

  const applications = sectionNode(builder, topic, "Aplicações", topic.applications);
  if (applications) children.push(applications);

  for (const child of topic.children) {
    if (!canAdd(builder)) break;
    children.push(topicNode(builder, child));
  }

  return register(builder, {
    id: topic.id,
    label: topic.title,
    detail: [topic.explanation, topic.keyIdea ? `Ideia central: ${topic.keyIdea}` : ""].filter(Boolean).join("\n\n"),
    kind: "topic",
    ref: { type: "topic", id: topic.id },
    time: topic.time,
    children,
  });
}

function conceptNode(builder: Builder, concept: StudyConcept): MindMapNode {
  const children: MindMapNode[] = [];
  const characteristics = sectionNode(
    builder,
    { id: concept.id, time: concept.time } as SummaryTopic,
    "Características",
    concept.characteristics,
  );
  if (characteristics) children.push(characteristics);
  const examples = sectionNode(
    builder,
    { id: concept.id, time: concept.time } as SummaryTopic,
    "Exemplos",
    concept.examples.map((example) => example.description),
  );
  if (examples) children.push(examples);

  return register(builder, {
    id: concept.id,
    label: concept.term,
    detail: [concept.definition, concept.explanation].filter(Boolean).join("\n\n"),
    kind: "concept",
    ref: { type: "concept", id: concept.id },
    time: concept.time,
    children,
  });
}

function formulaNode(builder: Builder, formula: StudyFormula): MindMapNode {
  const children: MindMapNode[] = [];
  if (formula.variables.length && canAdd(builder)) {
    const id = slugId("mm", `${formula.id}-variaveis`, builder.count);
    children.push(
      register(builder, {
        id,
        label: "Variáveis",
        detail: formula.variables
          .map((variable) => `${variable.symbol}: ${variable.meaning}${variable.unit ? ` (${variable.unit})` : ""}`)
          .join("\n"),
        kind: "detail",
        ref: null,
        time: formula.time,
        children: formula.variables.slice(0, 6).map((variable, index) =>
          register(builder, {
            id: `${id}-${index}`,
            label: `${variable.symbol} = ${variable.meaning}`,
            detail: `${variable.symbol}: ${variable.meaning}${variable.unit ? ` (${variable.unit})` : ""}`,
            kind: "detail",
            ref: null,
            time: formula.time,
            children: [],
          }),
        ),
      }),
    );
  }

  return register(builder, {
    id: formula.id,
    label: formula.name,
    detail: [formula.expression, formula.whenToUse, formula.interpretation].filter(Boolean).join("\n\n"),
    kind: "formula",
    ref: { type: "formula", id: formula.id },
    time: formula.time,
    children,
  });
}

function resolveLinkTarget(builder: Builder, term: string): string | null {
  const key = normalizeKey(term);
  if (!key) return null;
  const exact = builder.nodesByKey.get(key);
  if (exact) return exact;

  for (const [labelKey, nodeId] of builder.nodesByKey) {
    if (labelKey.length >= 4 && (labelKey.includes(key) || key.includes(labelKey))) return nodeId;
  }
  return null;
}

/**
 * Deriva o mapa mental do material já validado. Isso garante que o mapa nunca
 * contradiga o resumo e que cada nó aponte para uma explicação existente.
 */
export function buildMindMap(input: {
  lessonTitle: string;
  overview: string;
  topics: SummaryTopic[];
  concepts: StudyConcept[];
  formulas: StudyFormula[];
}): StudyMindMap {
  const builder: Builder = { count: 0, nodesByRef: new Map(), nodesByKey: new Map() };

  const children: MindMapNode[] = [];
  for (const topic of input.topics) {
    if (!canAdd(builder)) break;
    children.push(topicNode(builder, topic));
  }
  for (const concept of input.concepts) {
    if (!canAdd(builder)) break;
    children.push(conceptNode(builder, concept));
  }
  for (const formula of input.formulas) {
    if (!canAdd(builder)) break;
    children.push(formulaNode(builder, formula));
  }

  const root: MindMapNode = register(builder, {
    id: "mind-map-root",
    label: input.lessonTitle,
    detail: input.overview,
    kind: "root",
    ref: null,
    time: input.topics.find((topic) => topic.time)?.time ?? null,
    children,
  });

  const links: MindMapCrossLink[] = [];
  const seen = new Set<string>();
  const addLink = (from: string | undefined, targetTerm: string, label: string) => {
    if (!from || links.length >= MAX_CROSS_LINKS) return;
    const to = resolveLinkTarget(builder, targetTerm);
    if (!to || to === from) return;
    const key = `${from}>${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ from, to, label: label.length > 70 ? `${label.slice(0, 67)}…` : label });
  };

  const walkTopics = (topics: SummaryTopic[]) => {
    for (const topic of topics) {
      const from = builder.nodesByRef.get(`topic:${topic.id}`);
      for (const relation of topic.relations) {
        addLink(from, relation.term, relation.description || relation.term);
      }
      walkTopics(topic.children);
    }
  };
  walkTopics(input.topics);

  for (const concept of input.concepts) {
    const from = builder.nodesByRef.get(`concept:${concept.id}`);
    for (const relation of concept.relations) {
      addLink(from, relation.term, relation.description || relation.term);
    }
  }

  return { root, crossLinks: links };
}
