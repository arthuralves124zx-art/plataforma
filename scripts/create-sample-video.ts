import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * FIXTURE TÉCNICA — não é um vídeo importado.
 * Cria apenas um arquivo binário determinístico para validar o protocolo HTTP Range
 * em testes locais. Nunca é usado pela importação do Telegram nem pelo fluxo do Drive.
 */
const target = path.resolve(process.cwd(), process.env.STORAGE_DIR ?? "storage/videos");
mkdirSync(target, { recursive: true });
const file = path.join(target, "range-fixture.mp4");
const chunk = Buffer.alloc(1024);
for (let i = 0; i < chunk.length; i++) chunk[i] = i % 251;
writeFileSync(file, Buffer.concat(Array.from({ length: 64 }, () => chunk)));
console.log(`Fixture de teste criada em ${file} (64 KiB). Não é conteúdo de curso.`);
