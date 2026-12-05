/**
 * Ordenação das aulas pelo número exibido no título (ex.: "... | #43").
 * O importador grava as aulas na ordem de chegada, mas a sequência didática é
 * definida pelo `#` do título.
 */

/** Extrai o último `#N` do título; `null` quando não há numeração. */
export function lessonNumberFromTitle(title: string): number | null {
  const matches = title.match(/#\s*(\d+)/g);
  if (!matches?.length) return null;
  const digits = matches[matches.length - 1]!.replace(/\D/g, "");
  if (!digits) return null;
  const value = Number(digits);
  return Number.isFinite(value) ? value : null;
}

/** Posição 0-based derivada do `#N` do título. */
export function lessonPositionFromTitle(title: string): number | null {
  const number = lessonNumberFromTitle(title);
  return number === null ? null : Math.max(0, number - 1);
}

type OrderableLesson = { title: string; position: number };

/**
 * Ordena pelo `#N`. Empates preservam a posição atual; aulas sem número ficam
 * depois das numeradas, mantendo a ordem relativa entre elas.
 */
export function sortLessonsByTitleNumber<T extends OrderableLesson>(lessons: readonly T[]): T[] {
  return lessons
    .map((lesson, index) => ({ lesson, index, number: lessonNumberFromTitle(lesson.title) }))
    .sort((left, right) => {
      if (left.number !== null && right.number !== null) {
        if (left.number !== right.number) return left.number - right.number;
      } else if (left.number !== null) {
        return -1;
      } else if (right.number !== null) {
        return 1;
      }
      return left.lesson.position - right.lesson.position || left.index - right.index;
    })
    .map((entry) => entry.lesson);
}
