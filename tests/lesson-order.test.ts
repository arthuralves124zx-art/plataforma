import { describe, expect, it } from "vitest";
import {
  lessonNumberFromTitle,
  lessonPositionFromTitle,
  sortLessonsByTitleNumber,
} from "../src/lib/lesson-order";

describe("Ordenação das aulas pelo # do título", () => {
  it("extrai o último número do título", () => {
    expect(lessonNumberFromTitle("OBJETIVOS DAS BANDEIRAS | #43")).toBe(43);
    expect(lessonNumberFromTitle("PARTE 2 | #07")).toBe(7);
    expect(lessonNumberFromTitle("AULA #5 | #12")).toBe(12);
    expect(lessonNumberFromTitle("video_773")).toBeNull();
  });

  it("converte o número em posição 0-based", () => {
    expect(lessonPositionFromTitle("INSTRUÇÕES | #01")).toBe(0);
    expect(lessonPositionFromTitle("OBJETIVOS | #43")).toBe(42);
    expect(lessonPositionFromTitle("sem número")).toBeNull();
  });

  it("ordena pelo número mesmo quando as posições vieram da importação", () => {
    const lessons = [
      { id: "43", title: "OBJETIVOS DAS BANDEIRAS | #43", position: 0 },
      { id: "01", title: "INSTRUÇÕES | #01", position: 1 },
      { id: "02", title: "PORTUGAL E ESPANHA | #02", position: 2 },
      { id: "28", title: "O ENGENHO DE AÇÚCAR | #28", position: 3 },
    ];

    expect(sortLessonsByTitleNumber(lessons).map((lesson) => lesson.id)).toEqual([
      "01",
      "02",
      "28",
      "43",
    ]);
  });

  it("mantém aulas sem número depois das numeradas, preservando a ordem", () => {
    const lessons = [
      { id: "sem-1", title: "video_773", position: 0 },
      { id: "03", title: "ASTECAS | #03", position: 1 },
      { id: "sem-2", title: "outro vídeo", position: 2 },
      { id: "01", title: "INSTRUÇÕES | #01", position: 3 },
    ];

    expect(sortLessonsByTitleNumber(lessons).map((lesson) => lesson.id)).toEqual([
      "01",
      "03",
      "sem-1",
      "sem-2",
    ]);
  });

  it("desempata pelo posição atual quando o número repete", () => {
    const lessons = [
      { id: "conicas", title: "ROTAÇÃO DE CÔNICAS | #67", position: 67 },
      { id: "eixos", title: "ROTAÇÃO DE EIXOS | #67", position: 66 },
    ];

    expect(sortLessonsByTitleNumber(lessons).map((lesson) => lesson.id)).toEqual([
      "eixos",
      "conicas",
    ]);
  });
});
