# Plano técnico — Banco de Questões Luminn

## 1. Diagnóstico do projeto existente

| Área | Estado atual | Reaproveitamento |
| --- | --- | --- |
| Stack | Next.js 15 App Router, React 19, TS strict, Tailwind 3, Vitest 5, Zod 4 | Manter; nenhum framework novo |
| Banco | Prisma 6 + SQLite (`prisma/dev.db`), `db push`, sem migrations locais | Adicionar modelos **additivos**; nada de tabelas legadas alteradas destrutivamente |
| Auth | Sessão em DB (`sha256(token)`), cookies `lumina_session`/`lumina_csrf`, CSRF double-submit, `requireUser`/`requireAdmin`, rate limit | Usar diretamente;RBAC já existe |
| Storage | `src/lib/storage` (local com `resolveInside` + Google Drive), `ModuleFile`, `/api/files/[id]` (Range, `requireUser`) | Mesma abstração para PDFs/imagens de questões; sem segundo sistema de arquivos |
| AI | `assertAiAssistantEnabled`, Gemini com Zod (`generateGeminiJson`), limites, locks, pipeline de estudo | Classificação/explicações usam o mesmo cliente e o mesmo fail-closed |
| Matemática | `src/lib/math/latex.ts` (`splitMathText`, `hasMath`, `toLatex`) e `katex.ts` (`renderMathToHtml`) | Renderização de fórmulas sem nova dependência |
| Fila | `ImportJob`/`ImportItem`, worker em processo com `globalThis` guard, `instrumentation.ts`, recuperação de jobs stale | Espelhar o padrão para importação de provas |
| UI | `ui.tsx` (Button, Card, Badge, Alert…), `GlowCard`, sidebar liquid glass, `AdminTabs`, padrão `apiFetch` + `router.refresh()` | Reutilizar identidade visual e convenções de cliente |
| Rotas | `(app)` autenticado, `admin/*` com `notFound()` para não-admin, API Route Handlers com `parseBody`/`json`/`handleApiError` | Seguir exatamente o padrão |

**Decisão central:** nada de sistemas paralelos. Matéria = `Subject` existente; assunto/subassunto = nova árvore `QuestionTopic`; instituição, prova, questão, asset, tentativa, progresso e favorito são modelos novos. AI nunca sobrescreve enunciado/alternativas.

## 2. Modelo de dados (etapa 1)

Modelos novos: `Institution`, `Exam`, `QuestionTopic`, `Question`, `QuestionAsset`, `QuestionAttempt`, `QuestionProgress`, `QuestionFavorite`, `QuestionImportJob`, `QuestionImportItem`.

- `Question.subjectId`/`topicId` **nullable**: rascunho sem classificação segura não inventa dado.
- `Question.status`: `draft | review | approved | rejected`; só `approved` aparece para alunos.
- `Question.sourceHash` único = `sha256(enunciado normalizado + alternativas)` → duplicidade.
- `Question.correctOption` nullable: gabarito ausente permanece `null` + `needsReview`.
- `QuestionProgress` único por `(userId, questionId)` = estatística conta cada questão **uma vez**; `QuestionAttempt` mantém histórico completo de todas as resoluções.
- `QuestionAsset.kind`: `image | graph | table | formula | support_text`; binário em `storage/questions/`, LaTeX em texto (nunca convertido em descrição).

## 3. Importação de provas (etapas 2–4)

1. Admin envia PDF → `POST /api/admin/questoes/importar` (multipart) salva arquivo com `resolveInside`, cria `QuestionImportJob`.
2. Worker em processo (`src/lib/questions/importer/worker.ts` + `instrumentation.ts`, guard `globalThis`, `LUMINA_DISABLE_QUESTION_IMPORT_WORKER=1`) atualiza `phase/total/processed/failed/currentItem`, suporta cancelamento. Importação pesada não bloqueia a API.
3. Extração (`src/lib/questions/pdf/extract.ts`):
   - PDF digital: `pdfjs-dist` → `getTextContent()` agrupado por linha; regex de numeração `1.`, `2)` e alternativas `A)`…`E)`; textos de apoio antes do enunciado; detecção de gabarito por seção `GABARITO` + padrões de letras.
   - Imagens/gráficos/tabelas: `getOperatorList()` + `page.objs` → PNG (`pngjs`); classificação por contexto do texto; fórmulas detectadas por `hasMath` e guardadas como LaTeX.
   - PDF digitalizado: mesma página com pouco texto → imagem incorporada → OCR (`tesseract.js`, `por` com fallback `eng`), marcando `ocrUsed`/`needsReview` (OCR nunca é tratado como dado confiável).
4. Detecção de instituição/ano por nome do arquivo + texto; se ausente → `needsReview`, nunca chute.
5. Classificação (`src/lib/questions/classify.ts`): Gemini + Zod com taxonomia vinda do DB; validação contra slugs reais; baixa confiança/indisponibilidade → `review`.
6. Prévia administrativa → aprovação → questões publicadas.

## 4. Aluno e resolução (etapas 5–7)

- `GET /api/questoes`: filtros (instituição, ano, matéria, assunto, subassunto, dificuldade, resolvidas/não/acertos/erros, texto) + paginação `?page&pageSize`, somente `approved`.
- `GET /api/questoes/[id]`: enunciado, assets, alternativas, progresso do aluno.
- `POST /api/questoes/[id]/resposta`: grava `QuestionAttempt` e atualiza `QuestionProgress`; devolve acerto/erro, gabarito (quando existe), resolução e explicação do conteúdo.
- `POST /api/questoes/[id]/favorito`, caderno de erros derivado de `QuestionProgress.correct = false`, histórico em `QuestionAttempt`.
- `GET /api/questoes/desempenho`: totais, aproveitamento, por matéria/assunto, evolução mensal.
- `POST /api/questoes/[id]/explicacao`: Gemini (normal/simplificada) atrás do flag de IA e rate limit; **somente leitura** da questão.
- UI: `/banco-questoes`, `/[id]`, `/caderno-erros`, `/favoritas`, `/desempenho`; filtros com debounce, paginação, KaTeX, identidade Luminn, responsivo.

## 5. Painel administrativo (etapa 2)

`/admin/questoes` + aba em `AdminTabs` e item no `SiteSidebar`: upload, progresso do job (polling 2 s), prévia das questões, edição de enunciado/alternativas/classificação, associação de assets, aprovar/rejeitar/excluir, busca, marcação de duplicadas e pendências de revisão.

## 6. Desempenho e isolamento (etapa 8)

- Índices Prisma nos filtros mais usados; paginação sempre; `take` limitado.
- Assets com `Cache-Control: private, no-store` e checagem de `requireUser`.
- Todo dado do aluno filtrado por `userId` — nunca confiar em `id` recebido para acesso.
- Worker assíncrono; sem chamada de IA quando não há chave/flag; dedupe por hash antes de classificar.
- Testes Vitest: parser/gabarito/classificação/dedupe (puros) + rotas com isolation/CSRF/RBAC + progresso idempotente.

## 7. Ordem de execução neste ambiente (localhost)

Etapa 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8, com `npm run typecheck` e `npm test` ao fim de cada bloco. `db push` aplicado apenas ao banco local (`prisma/dev.db`); nada é deployado.

## 8. Riscos e limites conhecidos

- OCR depende de traineddata (`por`/`eng`) baixado em runtime; sem rede, a questão é sinalizada para revisão — nunca inventada.
- Classificação depende de `GEMINI_API_KEY` e `AI_ASSISTANT_ENABLED`; sem isso, questões ficam em `review`.
- Prova ENEM de teste: usarei um PDF **fixture sintético apenas em testes automatizados**, não inserido no banco (regra: não inventar questões no acervo). Para validação real, o administrador deve enviar uma prova oficial pelo painel.
- `db push` em SQLite com dados existentes é aditivo aqui; ainda assim farei backup de `dev.db` antes de aplicar.
