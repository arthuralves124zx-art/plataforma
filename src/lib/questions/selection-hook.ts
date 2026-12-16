import { useState, useCallback, useRef } from "react";

type QuestionSelectionMode = "none" | "single" | "multiple";

export interface UseQuestionSelectionResult {
  /** IDs das questões atualmente selecionadas */
  selectedIds: Set<string>;
  /** Número total de questões selecionadas */
  selectedCount: number;
  /** Se alguma questão está selecionada */
  hasSelection: boolean;
  /** Se o modo de seleção está ativo */
  isSelecting: boolean;
  /** Modo atual de seleção */
  mode: QuestionSelectionMode;
  /** Seleciona uma questão pelo ID */
  selectQuestion: (questionId: string) => void;
  /** Deseleciona uma questão pelo ID */
  deselectQuestion: (questionId: string) => void;
  /** Deselect all questions */
  deselectAll: () => void;
  /** Alterna o modo de seleção (para/ativa) */
  toggleMode: (newMode?: QuestionSelectionMode) => void;
  /** Seleciona todas as questões da página atual (preenchido via setPageIds) */
  selectAll: () => void;
  /** Define os IDs da página atual (ex.: após recarregar a listagem) */
  setPageIds: (ids: string[]) => void;
}

/**
 * Hook para gerenciar seleção múltipla de questões.
 *
 * @param options.selectedIds IDs iniciais já selecionados (útil para modo edição)
 * @param options.mode Modo inicial: "none" | "single" | "multiple"
 * @returns Objeto com estado e manipuladores de seleção
 */
export function useQuestionSelection(options?: {
  selectedIds?: string[];
  mode?: QuestionSelectionMode;
}): UseQuestionSelectionResult {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(options?.selectedIds ? new Set(options.selectedIds) : new Set());
  const [pageIds, setPageIdsState] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<QuestionSelectionMode>(options?.mode ?? "none");
  const pageIdsRef = useRef<Set<string>>(new Set());

  const selectQuestion = useCallback((questionId: string) => {
    setSelectedIds((prev) => {
      if (prev.has(questionId)) {
        return new Set(prev);
      }
      const newSet = new Set(prev);
      newSet.add(questionId);
      return newSet;
    });
  }, []);

  const deselectQuestion = useCallback((questionId: string) => {
    setSelectedIds((prev) => {
      const newSet = new Set(prev);
      newSet.delete(questionId);
      return newSet;
    });
  }, []);

  const deselectAll = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const selectAll = useCallback(() => {
    setSelectedIds(new Set(pageIdsRef.current));
  }, [pageIdsRef]);

  const setPageIds = useCallback((ids: string[]) => {
    setPageIdsState(new Set(ids));
    pageIdsRef.current = new Set(ids);
    // Mantém selecionadas apenas as que ainda existem na página
    setSelectedIds((prev) => {
      const next = new Set([...prev].filter((id) => pageIdsRef.current.has(id)));
      if (next.size === prev.size) return prev;
      return next;
    });
  }, []);

  const hasSelection = selectedIds.size > 0;
  const selectedCount = selectedIds.size;

  // Mudança de modo
  const toggleMode = useCallback((newMode: QuestionSelectionMode = "none" as QuestionSelectionMode) => {
    if (mode === newMode) {
      setMode("none");
      deselectAll();
    } else {
      setMode(newMode);
    }
  }, [mode, deselectAll]);

  return {
    selectedIds,
    selectedCount,
    hasSelection,
    isSelecting: mode !== "none",
    mode,
    selectQuestion,
    deselectQuestion,
    deselectAll,
    toggleMode,
    selectAll,
    setPageIds,
  };
}
