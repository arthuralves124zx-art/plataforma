import { describe, expect, it } from "vitest";
import { parseRangeHeader } from "../src/lib/storage/local";
import { normalizeTelegramPhone, parseTelegramLink } from "../src/lib/telegram/client";
import { decrypt, encrypt, sha256, safeEqual } from "../src/lib/crypto";
import { slugify } from "../src/lib/validation";
import { frontLabel, groupByFront, normalizeFront } from "../src/lib/fronts";
import { json } from "../src/lib/http";
import { displayPdfTitle, parsePdfCaption } from "../src/lib/pdf-catalog";

describe("Parsing de HTTP Range", () => {
  it("interpreta range fechado, aberto e sufixo", () => {
    expect(parseRangeHeader("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRangeHeader("bytes=500-", 1000)).toEqual({ start: 500, end: 999 });
    expect(parseRangeHeader("bytes=-50", 1000)).toEqual({ start: 950, end: 999 });
    expect(parseRangeHeader(null, 1000)).toBeNull();
  });
  it("detecta intervalos inválidos", () => {
    expect(parseRangeHeader("bytes=100-50", 1000)).toBe("invalid");
    expect(parseRangeHeader("bytes=1000-", 1000)).toBe("invalid");
    expect(parseRangeHeader("abc", 1000)).toBe("invalid");
  });
});

describe("Links do Telegram", () => {
  it("reconhece links de tópico em supergrupo privado", () => {
    expect(parseTelegramLink("https://t.me/c/1234567890/42")).toEqual({
      chatRef: -1001234567890, messageOrTopicId: 42, isForumPath: true,
    });
  });
  it("reconhece grupo público e mensagem", () => {
    expect(parseTelegramLink("https://t.me/meugrupo/123")).toEqual({
      chatRef: "meugrupo", messageOrTopicId: 123, isForumPath: false,
    });
  });
  it("rejeita domínios que não sejam t.me", () => {
    expect(() => parseTelegramLink("https://example.com/c/1/2")).toThrow();
  });
  it("normaliza telefone para o formato internacional", () => {
    expect(normalizeTelegramPhone("5519996410122")).toBe("+5519996410122");
    expect(normalizeTelegramPhone("+55 (19) 99641-0122")).toBe("+5519996410122");
    expect(normalizeTelegramPhone("  +5519996410122  ")).toBe("+5519996410122");
  });
});

describe("Respostas da API", () => {
  it("serializa BigInt em respostas JSON", async () => {
    const response = json({ size: 10n, nested: { id: 2n } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ size: 10, nested: { id: 2 } });
  });
});

describe("Criptografia e utilitários", () => {
  it("cifra e decifra credenciais com autenticação", () => {
    const payload = "token-sensível-123";
    const encrypted = encrypt(payload);
    expect(encrypted).not.toContain(payload);
    expect(decrypt(encrypted)).toBe(payload);
  });
  it("usa hash determinístico e comparação segura", () => {
    expect(sha256("abc")).toBe(sha256("abc"));
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
  });
  it("gera slugs sem acentos", () => {
    expect(slugify("Física Quântica")).toBe("fisica-quantica");
  });
});

describe("Frentes didáticas", () => {
  it("normaliza códigos e rótulos por matéria", () => {
    expect(normalizeFront(undefined)).toBe("F1");
    expect(normalizeFront("F3")).toBe("F3");
    expect(frontLabel("Física", "F1")).toBe("Frente 1 · Mecânica");
    expect(frontLabel("Matemática", "F3")).toBe("Frente 3 · Análise e Estatística");
    expect(frontLabel("Biologia", "F2")).toBe("Frente 2 · Genética, Evolução e Diversidade");
    expect(frontLabel("Química", "F3")).toBe("Frente 3 · Orgânica, Nuclear e Revisão");
    expect(frontLabel("História", "F1")).toBe("Frente 1 · História do Brasil");
    expect(frontLabel("Linguagens", "F3")).toBe("Frente 3 · Revisão e ENEM");
    expect(frontLabel("Redação", "F1")).toBe("Frente 1 · Fundamentos da Redação");
  });

  it("agrupa na ordem universal e ordena módulos dentro da frente", () => {
    const groups = groupByFront(
      [
        { name: "Eletromagnetismo", front: "F3", sortOrder: 0 },
        { name: "MRU", front: "F1", sortOrder: 1 },
        { name: "Mecânica", front: "F1", sortOrder: 0 },
        { name: "Óptica", front: "F2", sortOrder: 0 },
      ],
      "Física",
    );

    expect(groups.map((group) => group.code)).toEqual(["F1", "F2", "F3"]);
    expect(groups[0]!.modules.map((module) => module.name)).toEqual(["Mecânica", "MRU"]);
    expect(groups[0]!.label).toBe("Frente 1 · Mecânica");
  });
});

describe("PDFs de apoio", () => {
  it("classifica os três grupos pela palavra inicial da legenda", () => {
    expect(parsePdfCaption("CINEMÁTICA VETORIAL: MATERIAL")).toMatchObject({
      title: "CINEMÁTICA VETORIAL", label: "MATERIAL", category: "material",
    });
    expect(parsePdfCaption("MATRIZES: EXERCÍCIOS DE EMBASAMENTO").category).toBe("exercises");
    expect(parsePdfCaption("TRIÂNGULO: EXERCÍCIOS DE APROFUNDAMENTO").category).toBe("deepening");
    expect(parsePdfCaption("PROBABILIDADE CONDICIONAL: APROFUNDAMENTO").category).toBe("deepening");
  });

  it("mantém material com sufixo de aprofundamento no grupo material", () => {
    expect(parsePdfCaption("GRAVITAÇÃO: MATERIAL (APROFUNDAMENTO I)")).toMatchObject({
      label: "MATERIAL (APROFUNDAMENTO I)", category: "material",
    });
    expect(parsePdfCaption("ONDAS ESTACIONÁRIAS: MATERIAIS").category).toBe("material");
  });

  it("esconde o subtema quando ele repete o nome do módulo", () => {
    expect(displayPdfTitle("CINEMÁTICA VETORIAL", "Cinemática Vetorial")).toBeNull();
    expect(displayPdfTitle("ÂNGULOS E CONCEITOS INICIAIS", "Geometria Plana")).toBe("ÂNGULOS E CONCEITOS INICIAIS");
  });
});
