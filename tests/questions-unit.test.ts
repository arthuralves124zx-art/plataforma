import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { PNG } from "pngjs";
import { extractExamPdf } from "../src/lib/questions/pdf";
import { parseQuestionLines } from "../src/lib/questions/parse";
import { parseAnswerKey } from "../src/lib/questions/gabarito";
import { questionSourceHash } from "../src/lib/questions/hash";
import { detectExamMetadata } from "../src/lib/questions/metadata";
import type { PdfLine } from "../src/lib/questions/types";

function line(text: string, page = 1, y = 0): PdfLine {
  return { text, page, y, x: 50 };
}

describe("Gabarito", () => {
  it("lê pares número-alternativa e ignora números fora do intervalo", () => {
    const answers = parseAnswerKey("GABARITO\n1 - A  2) C\n03: D\n2019 E\n4-B");
    expect(answers.get(1)).toBe("A");
    expect(answers.get(2)).toBe("C");
    expect(answers.get(3)).toBe("D");
    expect(answers.get(4)).toBe("B");
    expect(answers.has(2019)).toBe(false);
  });

  it("aceita formato compacto de tabela", () => {
    const answers = parseAnswerKey("1A 2B 3C 4D 5E");
    expect(Array.from(answers.entries())).toEqual([
      [1, "A"],
      [2, "B"],
      [3, "C"],
      [4, "D"],
      [5, "E"],
    ]);
  });
});

describe("Parser de questões", () => {
  it("separa enunciado, alternativas e texto de apoio", () => {
    const result = parseQuestionLines([
      line("Texto para as questões 1 a 2"),
      line("Leia o texto a seguir para responder."),
      line("1. Qual é a capital do Brasil?"),
      line("A) São Paulo"),
      line("B) Brasília"),
      line("C) Rio de Janeiro"),
      line("D) Salvador"),
      line("E) Recife"),
      line("2. Quanto é 2 + 2?"),
      line("A) 3"),
      line("B) 4"),
      line("C) 5"),
      line("D) 6"),
      line("E) 7"),
      line("GABARITO"),
      line("1 - B"),
      line("2 - B"),
    ]);

    expect(result.questions).toHaveLength(2);
    expect(result.questions[0]!.statement).toBe("Qual é a capital do Brasil?");
    expect(result.questions[0]!.supportText).toContain("Leia o texto");
    expect(result.questions[0]!.alternatives.map((alternative) => alternative.key)).toEqual(["A", "B", "C", "D", "E"]);
    expect(result.questions[0]!.correctOption).toBe("B");
    expect(result.questions[1]!.correctOption).toBe("B");
  });

  it("preserva fórmulas como assets sem alterar o enunciado", () => {
    const statement = "Um corpo em movimento uniforme tem $v = v_0 + at$. Qual o valor de v?";
    const result = parseQuestionLines([
      line(`1. ${statement}`),
      line("A) 1"),
      line("B) 2"),
      line("C) 3"),
      line("D) 4"),
      line("E) 5"),
    ]);
    expect(result.questions[0]!.statement).toBe(statement);
    expect(result.questions[0]!.assets.some((asset) => asset.kind === "formula")).toBe(true);
  });

  it("marca alternativas incompletas para revisão", () => {
    const result = parseQuestionLines([
      line("1. Questão sem alternativas suficientes"),
      line("A) única"),
    ]);
    expect(result.questions[0]!.issues).toContain("Alternativas incompletas");
  });
});

describe("Hash de duplicidade", () => {
  it("ignora acentos, caixa e pontuação", () => {
    const first = questionSourceHash("Qual é a capital?", [
      { key: "A", text: "São Paulo" },
      { key: "B", text: "Brasília" },
    ]);
    const second = questionSourceHash("qual e a capital", [
      { key: "A", text: "sao paulo" },
      { key: "B", text: "brasilia" },
    ]);
    expect(first).toBe(second);
  });

  it("muda quando uma alternativa muda", () => {
    const base = questionSourceHash("Pergunta", [{ key: "A", text: "Sim" }, { key: "B", text: "Não" }]);
    const changed = questionSourceHash("Pergunta", [{ key: "A", text: "Sim" }, { key: "B", text: "Talvez" }]);
    expect(changed).not.toBe(base);
  });
});

describe("Metadados da prova", () => {
  it("detecta instituição e ano no nome do arquivo", () => {
    const metadata = detectExamMetadata("ENEM_2019_dia1.pdf", "");
    expect(metadata.institutionSlug).toBe("enem");
    expect(metadata.year).toBe(2019);
    expect(metadata.examName).toBe("ENEM 2019");
  });

  it("não inventa ano quando há vários sem âncora", () => {
    const metadata = detectExamMetadata("prova.pdf", "Questões de 1998, 2005 e 2019 sobre história.");
    expect(metadata.year).toBeNull();
  });

  it("não inventa instituição desconhecida", () => {
    const metadata = detectExamMetadata("prova.pdf", "Processo seletivo de uma faculdade qualquer, 2022.");
    expect(metadata.institutionSlug).toBeNull();
  });
});

describe("Extração de PDF", () => {
  it("extrai questões, gabarito e imagem de um PDF digital", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, 842]);
    const draw = (text: string, y: number) => page.drawText(text, { x: 50, y, size: 11, font });

    draw("ENEM 2019", 800);
    draw("1. Qual e a capital do Brasil?", 760);
    draw("A) Sao Paulo", 735);
    draw("B) Brasilia", 715);
    draw("C) Rio de Janeiro", 695);
    draw("D) Salvador", 675);
    draw("E) Recife", 655);
    draw("Grafico de apoio", 600);

    const png = new PNG({ width: 200, height: 130 });
    png.data.fill(180);
    const image = await doc.embedPng(PNG.sync.write(png));
    page.drawImage(image, { x: 60, y: 430, width: 200, height: 130 });

    draw("GABARITO", 360);
    draw("1 - B", 340);

    const result = await extractExamPdf(Buffer.from(await doc.save()));
    expect(result.pages).toBe(1);
    expect(result.questions).toHaveLength(1);
    const question = result.questions[0]!;
    expect(question.statement).toContain("capital do Brasil");
    expect(question.alternatives).toHaveLength(5);
    expect(question.correctOption).toBe("B");
    expect(question.assets.some((asset) => asset.data && asset.mimeType === "image/png")).toBe(true);
  });
});
