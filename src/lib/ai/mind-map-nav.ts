import type { MindMapNode, StudyMindMap } from "./material-schema";

/** Índices de navegação do mapa mental: nó por id e pai por id. */
export type MindMapIndex = {
  nodeById: Map<string, MindMapNode>;
  parentById: Map<string, string | null>;
};

export function indexMindMap(root: MindMapNode): MindMapIndex {
  const nodeById = new Map<string, MindMapNode>();
  const parentById = new Map<string, string | null>();

  const walk = (node: MindMapNode, parentId: string | null) => {
    nodeById.set(node.id, node);
    parentById.set(node.id, parentId);
    for (const child of node.children) walk(child, node.id);
  };

  walk(root, null);
  return { nodeById, parentById };
}

/** Caminho da raiz até o nó informado, na ordem de leitura. */
export function mindMapPath(index: MindMapIndex, id: string): MindMapNode[] {
  const path: MindMapNode[] = [];
  let current = index.nodeById.get(id);
  let guard = 0;

  while (current && guard < 512) {
    path.unshift(current);
    const parentId = index.parentById.get(current.id);
    current = parentId ? index.nodeById.get(parentId) : undefined;
    guard += 1;
  }

  return path;
}

/**
 * Nós ligados ao nó por referências cruzadas, em qualquer direção.
 * Usado para transformar as linhas tracejadas do mapa em atalhos clicáveis.
 */
export function relatedMindMapNodes(
  mindMap: StudyMindMap,
  index: MindMapIndex,
  id: string,
): MindMapNode[] {
  const seen = new Set<string>();
  const related: MindMapNode[] = [];

  for (const link of mindMap.crossLinks) {
    const otherId = link.from === id ? link.to : link.to === id ? link.from : null;
    if (!otherId || otherId === id || seen.has(otherId)) continue;
    seen.add(otherId);
    const node = index.nodeById.get(otherId);
    if (node) related.push(node);
  }

  return related;
}
