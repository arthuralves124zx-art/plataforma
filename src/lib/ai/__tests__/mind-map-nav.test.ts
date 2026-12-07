import { describe, expect, it } from "vitest";
import type { MindMapNode, StudyMindMap } from "../material-schema";
import { indexMindMap, mindMapPath, relatedMindMapNodes } from "../mind-map-nav";

function makeNode(partial: Partial<MindMapNode> & { id: string }): MindMapNode {
  return {
    label: partial.id,
    detail: "",
    kind: "detail",
    ref: null,
    time: null,
    children: [],
    ...partial,
  };
}

function makeMap(): StudyMindMap {
  const leaf = makeNode({ id: "leaf", label: "Detalhe", kind: "detail" });
  const branch = makeNode({ id: "branch", label: "Ramo", kind: "topic", children: [leaf] });
  const other = makeNode({ id: "other", label: "Outro", kind: "concept" });
  const root = makeNode({ id: "root", label: "Aula", kind: "root", children: [branch, other] });
  return {
    root,
    crossLinks: [
      { from: "branch", to: "other", label: "relaciona" },
      { from: "other", to: "branch", label: "volta" },
      { from: "leaf", to: "other", label: "detalhe" },
    ],
  };
}

describe("mind-map-nav", () => {
  it("indexa todos os nós e seus pais", () => {
    const index = indexMindMap(makeMap().root);

    expect([...index.nodeById.keys()].sort()).toEqual(["branch", "leaf", "other", "root"]);
    expect(index.parentById.get("root")).toBeNull();
    expect(index.parentById.get("branch")).toBe("root");
    expect(index.parentById.get("leaf")).toBe("branch");
  });

  it("monta o caminho da raiz até o nó", () => {
    const index = indexMindMap(makeMap().root);

    expect(mindMapPath(index, "leaf").map((node) => node.id)).toEqual(["root", "branch", "leaf"]);
    expect(mindMapPath(index, "root").map((node) => node.id)).toEqual(["root"]);
    expect(mindMapPath(index, "inexistente")).toEqual([]);
  });

  it("lista referências cruzadas nas duas direções, sem repetir", () => {
    const map = makeMap();
    const index = indexMindMap(map.root);

    expect(relatedMindMapNodes(map, index, "branch").map((node) => node.id)).toEqual(["other"]);
    expect(relatedMindMapNodes(map, index, "other").map((node) => node.id)).toEqual(["branch", "leaf"]);
    expect(relatedMindMapNodes(map, index, "root")).toEqual([]);
  });
});
