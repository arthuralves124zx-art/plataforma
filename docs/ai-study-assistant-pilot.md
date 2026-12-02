# Assistente de estudos — apostila IA v2

O assistente transforma a transcrição de uma videoaula em uma **apostila
didática**: resumo hierárquico, conceitos, fórmulas, pontos para prova, mapa
mental interativo, revisão e flashcards — todos ancorados nos timestamps reais
da transcrição. Continua **desligado por padrão** (`AI_ASSISTANT_ENABLED`); com a
flag desligada, o player, o catálogo e o fluxo atual ficam idênticos, todas as
rotas do assistente respondem `404` e nenhum áudio é enviado. Toda a
implementação é aditiva: modelos novos no Prisma, rotas em `/api/ai/*`, o
componente `src/components/ai-study-assistant.tsx` e os pacotes
`src/lib/ai/` + `src/components/study-material/`.

> Estado atual: a UI está integrada ao player (consentimento, transcrição ao
> vivo, apostila em abas, “Continuar transcrição” para aulas parciais e
> regeneração quando o material fica desatualizado). O banco de desenvolvimento
> já foi migrado; não é preciso rodar `prisma db push` de novo no `dev.db`.

## Arquitetura

```
AiStudyAssistant (client)
   │  POST /api/ai/transcript/start            → reserva lock + sessão (não chama IA)
   │  POST /api/ai/transcript/chunk  (× N)     → Groq Whisper (HTTPS, server-side)
   │  POST /api/ai/transcript/finish           → pipeline Gemini v2 (análise + produção)
   │  GET/POST /api/ai/material                → lê a apostila / regenera quando stale
   ▼
src/app/api/ai/**  ── requireUser + requireCsrf + feature flag
   │
src/lib/ai/
   ├─ groq.ts         transcribeChunk()   fetch nativo, FormData, timeout 30s
   ├─ gemini.ts       cliente Gemini com validação Zod e retry de JSON inválido
   ├─ pipeline.ts     análise por chunks → merge → produção → validação → normalização
   ├─ prompts.ts      prompts de análise e de produção didática (PT-BR)
   ├─ material-schema.ts  contrato v2 (Zod + tipos) da apostila
   ├─ timestamps.ts   ancoragem em segmentos reais + hash/staleness da transcrição
   ├─ mind-map.ts     derivação determinística do mapa mental
   ├─ store.ts        helpers Prisma + upgrade de material legado v1
   ├─ limits.ts       rate limit em memória + concorrência
   ├─ schemas.ts      Zod de entrada (chunks e requests)
   └─ flags.ts        assertAiAssistantEnabled()
```

- **Transcrição**: o componente captura o áudio do `<video>` via
  `captureStream()` + `MediaRecorder` e envia chunks de ~30s (`AI_CHUNK_SEC`) em
  `audioBase64` JSON. Cada chunk vira um segmento com `seq`, `startSec`,
  `endSec` e texto. Pausar o vídeo pausa o envio; seek descarta o trecho em
  andamento.
- **Celular**: Safari/iOS não implementa `captureStream()`. Nesses navegadores
  (`src/lib/audio-capture.ts`) o áudio é roteado por Web Audio
  (`createMediaElementSource` → `MediaStreamAudioDestinationNode`) e gravado
  pelo `MediaRecorder`; o mesmo nó também alimenta o `destination` para o aluno
  continuar ouvindo a aula. O `MediaRecorder` usa timeslice de 1s porque o blob
  único do Safari às vezes chega sem finalização e o Whisper transcreve só o
  começo. Para validar esse caminho no desktop, use `?aiCapture=webaudio` na URL
  da aula.
- **Apostila v2**: o `finish` roda o pipeline em etapas — (1) análise da
  transcrição em chunks, (2) merge da análise, (3) produção única do material,
  (4) validação/normalização com Zod e retry. O material é salvo por aula
  (`lessonId` único), reutilizado por todos os alunos e marcado como
  **desatualizado** quando a transcrição muda ou a versão do pipeline sobe.
- **Proveniência**: cada item declara `lesson`, `ai_complement` ou
  `exam_complement`. Só o primeiro vem da fala do professor; os demais são
  complementos didáticos/prova e a UI os rotula.
- **Timestamps**: só existem se ancorados em segmentos reais. Itens sem tempo
  próprio herdam o intervalo do tópico/conceito e recebem `approximate: true`.
  A UI mostra `≈` quando o tempo é aproximado.
- **Mapa mental**: derivado deterministicamente do resumo/conceitos/fórmulas,
  com nós, ramificações, conexões, expandir/recolher, zoom e navegação para o
  vídeo. Como é derivado, nunca aponta para IDs inexistentes.
- **Sem WebSocket, sem streaming de áudio no servidor.** A única dependência
  nova é `katex` para renderizar fórmulas.
- **Isolamento**: `lessonId`/`transcriptId` são referências lógicas, sem FK em
  `Lesson`, para permitir remover o assistente sem migração destrutiva.

## Contrato do material v2

`LessonStudyMaterial` guarda `pipelineVersion`, `transcriptHash`,
`generatedById`, `analysisJson`, `mindMapJson`, `metaJson` e `lastError` além
dos JSONs de conteúdo. O material continua sendo **um por aula** (unique
`lessonId`) — gerar uma vez serve para todos os alunos. `generatedById` registra
quem pediu a geração.

Campos de tempo usam `startTime`, `endTime` e `sourceSegmentIds` normalizados
para `time: { start, end, approximate?, segmentIds }`. O `metaJson` inclui
cobertura transcrita (`coverage`), avisos (`warnings`) e `generatedAt`.

Materiais antigos (v1) são lidos e convertidos para o formato v2 em memória,
com aviso de que devem ser atualizados. A data exibida usa `updatedAt` quando o
`generatedAt` legado é a sentinela da época Unix.

## Interface

O card "Assistente de Estudos" aparece no player de quem tem a flag ligada.
Fluxo: consentimento → ativação → transcrição ao vivo → "Encerrar e gerar
material" (ou fim do vídeo) → apostila em abas: **Resumo, Conceitos, Fórmulas,
Pontos para prova, Mapa mental, Revisão e Flashcards**. Quando o `GET` inicial
encontra uma transcrição `partial`, o card mostra os trechos já salvos e oferece
"Continuar transcrição"; a UI avisa que os novos trechos serão **adicionados**
sem apagar os antigos. Se o navegador não tiver `MediaRecorder`,
`captureStream()` ou um codec aceito, o botão de ativação fica desabilitado com
uma explicação.

- **Continuar resumo**: quando já existe uma apostila parcial (cobertura menor
  que a duração da aula), o botão principal vira **"Continuar resumo"**. Ao
  confirmar, o player volta para o **último ponto efetivamente analisado**
  (não para o tempo atual do vídeo), a captura recomeça dali e o `finish` entra
  em modo incremental: analisa **somente os trechos novos** e funde com o
  material existente, sem apagar tópicos, conceitos, fórmulas, pontos,
  flashcards ou timestamps anteriores. O progresso fica salvo no banco
  (`coverage` no material), então sobrevive a recarregar a página e pode ser
  repetido quantas vezes forem necessárias.
- **Parcial ≠ concluído**: chegar ao fim do vídeo não marca a aula como
  totalmente resumida. O status só vira `completed` quando a cobertura
  analisada atinge ~95% da duração da videoaula; caso contrário continua
  `partial` e o botão "Continuar resumo" permanece disponível.

- **Timestamps clicáveis**: cada trecho do material tem um botão “Ir para …” que
  posiciona o vídeo. Se o vídeo estava pausado, continua pausado; se estava
  tocando, continua tocando. Tempos aproximados aparecem como `≈1:13`.
- **Fórmulas**: renderizadas com KaTeX (`math-text.tsx`) e com bloco de
  variáveis, quando usar, unidades, exemplo e interpretação.
- **Mapa mental**: expandir/recolher ramos, zoom, arrastar para navegar, clicar
  em um nó para ver a explicação, abrir o item no material ou ir ao vídeo.
- **Flashcards**: virar, avançar/voltar, embaralhar e reiniciar.
- **Material desatualizado**: banner âmbar com “Atualizar material”; a
  regeneração usa a transcrição salva e substitui a apostila quando termina.
- **Responsividade**: abas com scroll horizontal, mapa com scroll/zoom e
  cartões em coluna no mobile.

Limitações reais da UI:

- `captureStream()` do `<video>` **não faz parte do Media Capture Baseline**; o
  assistente só ativa quando o navegador expõe `captureStream`/`mozCaptureStream`.
- O componente não faz mixagem de áudio: captura apenas a faixa do vídeo.
- O envio é sequencial por aula; não há upload paralelo nem reenvio em segundo
  plano depois que a aba fecha.

## Variáveis de ambiente

| Variável | Padrão | Uso |
| --- | --- | --- |
| `AI_ASSISTANT_ENABLED` | `"false"` | Liga/desliga todas as rotas `/api/ai/*`. |
| `GROQ_API_KEY` | vazio | Chave da Groq (transcrição). |
| `GEMINI_API_KEY` | vazio | Chave do Google Gemini (resumo). |
| `GROQ_MODEL` | `"whisper-large-v3"` | Modelo de transcrição da Groq. |
| `GEMINI_MODEL` | `"gemini-3.5-flash-lite"` | Modelo do Gemini. **Confirme o nome disponível na sua conta** e sobrescreva se necessário. |
| `AI_MAX_CONCURRENT_TRANSCRIPTS` | `"1"` | Transcrições simultâneas por processo. |
| `AI_CHUNK_SEC` | `"30"` | Tamanho sugerido do chunk devolvido no `start`. |
| `AI_MAX_CHUNK_MB` | `"2"` | Tamanho máximo do áudio por chunk. |
| `AI_RATE_LIMIT_PER_MIN` | `"30"` | Chunks/resumos por minuto por usuário. |
| `AI_RATE_LIMIT_PER_DAY` | `"500"` | Chunks/resumos por dia por usuário. |

Nenhuma chave real deve ser commitada. Sem `GROQ_API_KEY`, o endpoint de chunk
responde 503 e marca a transcrição como `partial`. Sem `GEMINI_API_KEY`, o
`finish` grava material `pending` e responde `status: "partial"`.

## Como ativar a flag

No `.env` do ambiente (nunca no repositório):

```env
AI_ASSISTANT_ENABLED="true"
GROQ_API_KEY="sua-chave"
GEMINI_API_KEY="sua-chave"
```

Reinicie o processo. Com a flag desligada, **todas** as rotas do assistente
respondem `404` (mesmo para usuários autenticados), então o site atual continua
idêntico: o card do assistente não é renderizado e nenhum áudio é capturado.

## Endpoints

Todos: `runtime = "nodejs"`, `dynamic = "force-dynamic"`, `Cache-Control:
no-store`, autenticação por cookie de sessão. POSTs exigem CSRF
(`x-csrf-token` + cookie `lumina_csrf`).

### `GET /api/ai/transcript?lessonId=...`

Somente leitura. Nunca chama Groq/Gemini e nunca cria registros.

```json
{
  "status": "idle | starting | transcribing | finalizing | completed | partial | failed",
  "lessonDurationSec": 1076,
  "analyzedUntilSec": 420,
  "materialCoverage": [{ "start": 0, "end": 420 }],
  "pendingSegmentCount": 0,
  "transcript": { "text": "...", "coverage": [{ "start": 0, "end": 30 }], "...": "..." },
  "segments": [{ "seq": 0, "startSec": 0, "endSec": 30, "text": "...", "isFinal": true }],
  "material": null
}
```

`analyzedUntilSec` é o fim do último intervalo **analisado pelo material** (não
o tempo atual do player) e `pendingSegmentCount` conta trechos transcritos além
desse ponto. A UI usa esses campos para decidir entre "Ativar Assistente" e
"Continuar resumo" e para posicionar o vídeo na retomada.

Sem registro: `{ "status": "idle", "lessonDurationSec": 1076, "analyzedUntilSec": null, "materialCoverage": [], "pendingSegmentCount": 0, "transcript": null, "segments": [], "material": null }`.

### `POST /api/ai/transcript/start`

Corpo: `{ "lessonId": "...", "language": "pt-BR" }` (language opcional).
Se transcrição **e** material já estiverem `completed` **e** a cobertura do
material cobrir ~95% da duração da aula, responde
`{ "cached": true, "status": "completed" }` sem chamar IA. Caso contrário,
reserva/renova o lock, marca `starting` e responde:

```json
{
  "cached": false,
  "status": "starting",
  "sessionId": "<transcriptId>",
  "chunkSec": 30,
  "nextSeq": 8
}
```

`nextSeq` é `max(seq) + 1` dos segmentos já salvos (`0` se não houver nenhum).
O cliente usa esse valor como `seq` inicial ao retomar uma transcrição
`partial`, para nunca sobrescrever trechos antigos.

Reaquisição: o `start` pode ser chamado de novo para retomar a mesma sessão.
Permitido quando a transcrição está `idle`, `partial` ou `failed`, quando o lock
expirou (mesmo de outro usuário) e quando o lock ativo é do próprio usuário.
Continuam `409`:

- `finalizing`;
- lock ativo de **outro** usuário (mensagem "Outra pessoa está transcrevendo
  esta aula.").

`completed` com material completo nunca chega a reservar lock: devolve
`cached: true`. Não abre WebSocket nem chama Groq.

### `POST /api/ai/transcript/chunk`

Corpo JSON:

```json
{
  "lessonId": "...",
  "sessionId": "...",
  "seq": 0,
  "startSec": 0,
  "endSec": 30,
  "audioBase64": "...",
  "mimeType": "audio/webm"
}
```

Valida sessão/lock/dono, tamanho (`AI_MAX_CHUNK_MB`), rate limit e concorrência.
Com `GROQ_API_KEY`, transcreve via
`https://api.groq.com/openai/v1/audio/transcriptions` (multipart, `language=pt`,
`response_format=verbose_json`, timeout 30s), grava o segmento e atualiza
`textFull`/`coverageJson`. Retry do mesmo `seq` sobrescreve o segmento.

Erros: `429` cota gratuita, `504` timeout, `502` falha de transcrição, `503` chave
ausente. Em erro a transcrição fica `partial` (ou `failed` em 401/403), **nunca**
`completed`.

No cliente, o envio usa `keepalive: true` apenas quando o corpo (base64 + JSON)
tem no máximo **60.000 bytes** — acima disso o navegador rejeita o keepalive
(limite prático de ~64 KiB). Chunks normais de 30s (~240 KB binários / ~320 KB
em base64) são enviados **sem** keepalive; se a página descarregar nesse
momento, os últimos segundos podem ser perdidos sem exibir erro confuso. O
`finish` tem corpo pequeno e mantém keepalive.

Se o `chunk` responder `409` (lock expirado ou sessão finalizada), o cliente
chama `POST /start` **uma vez** para re-adquirir a sessão e reenvia o mesmo
`seq` (o upsert é idempotente). Se o `start` também responder `409`, mostra
"Outra pessoa está transcrevendo esta aula." e para; se responder `completed`,
hidrata o material e para.

### `POST /api/ai/transcript/finish`

Corpo: `{ "lessonId": "...", "sessionId": "..." }`. Marca `finalizing` e escolhe
o modo automaticamente:

- **Sem material anterior** (`mode: "full"`): roda o pipeline v2 completo
  (`generateStudyMaterial`) sobre a transcrição inteira e salva a apostila.
- **Com material anterior e trechos novos** (`mode: "continued"`): analisa
  **somente o delta** além do `analyzedUntilSec` do material, usando um prompt de
  complemento que recebe um digest do conteúdo já coberto. O resultado é fundido
  ao material existente por `mergeStudyMaterials` (tópicos/conceitos/fórmulas e
  demais listas são deduplicados e complementados, preservando ids e textos
  antigos), a cobertura é unida e o mapa mental é reconstruído.
- **Sem trechos novos** (`mode: "no_new_content"`): não chama IA; devolve o
  material atual intacto e apenas normaliza o status.

O status da transcrição só vira `completed` quando a cobertura total cobre ~95%
da duração da aula; caso contrário fica `partial`, permitindo continuar depois.
A análise e a produção usam a transcrição real, com prompts em PT-BR que separam
conteúdo da aula de complementos didáticos/prova.

Sem chave/transcrição vazia: `200` com `{ "status": "partial", "reason": ... }`,
material `pending` e lock liberado. Falha do Gemini: material `pending`/`failed`,
transcrição `partial`/`failed`, lock liberado, erro `502`/`429`/`504`. Em falha
no modo incremental, o material anterior **não** é sobrescrito: apenas o status
fica `failed`/`generating` e o conteúdo antigo continua disponível.

### `GET /api/ai/material?lessonId=...`

Retorna a apostila serializada e um indicador de staleness:

```json
{ "status": "completed", "stale": false, "material": { "...": "..." } }
```

`stale: true` quando o `transcriptHash` salvo difere do hash da transcrição
atual ou quando a `pipelineVersion` do material é menor que a atual. O conteúdo
antigo continua visível; a UI oferece “Atualizar material”.

### `POST /api/ai/material`

Corpo: `{ "lessonId": "...", "force": false }`. Regenera a apostila a partir da
transcrição já salva (não reenvia áudio, não chama Groq), respeitando rate limit
e concorrência. Sem `force`, responde `cached: true` quando o material está
atualizado. Útil para material desatualizado ou legado. Devolve o material
atualizado e `stale: false`.

## Limites e concorrência

- Rate limit em memória por usuário (minuto e dia). Em cluster cada processo tem
  seu próprio contador; para produção real, trocar por Redis.
- Concorrência de transcrições por processo (`AI_MAX_CONCURRENT_TRANSCRIPTS`,
  padrão 1).
- Ao estourar: HTTP `429` com mensagem **"Cota gratuita atingida."**
- Lock por aula (`AiProcessingLock`) com TTL de **10 min**, renovado a cada
  chunk. Uma pausa longa (mais de 10 min sem chunks) faz o lock expirar; o
  próximo chunk recebe `409` e o cliente tenta re-adquirir a sessão pelo
  `start`. Lock vencido pode ser retomado por qualquer usuário autenticado —
  por isso o piloto é restrito e não deve ser usado em aulas confidenciais.

## Status

`LessonTranscript.status`:
`idle → starting → transcribing → finalizing → completed`, com `partial`/`failed`
em falhas. `completed` exige cobertura de ~95% da duração da aula; abaixo disso o
status fica `partial` mesmo que o vídeo tenha chegado ao fim.
`LessonStudyMaterial.status`: `pending → generating → completed`, ou `failed`.

## Limitações conhecidas do piloto

- **Keepalive:** só é usado até 60.000 bytes de corpo. Chunks de ~30s são
  grandes demais e vão sem keepalive; fechar a aba no meio do envio pode perder
  os últimos segundos.
- **Lock TTL de 10 min:** pausas longas expiram o lock. O cliente trata o `409`
  re-adquirindo a sessão uma vez; se outra pessoa estiver com o lock, a captura
  para com aviso.
- **Transcrição parcial/`nextSeq`:** retomar uma aula `partial` continua a
  numeração a partir de `max(seq)+1`. Segmentos antigos não são sobrescritos,
  mas trechos pulados durante a pausa continuam faltando (a cobertura pode ter
  buracos).
- **`captureStream()`:** não é Baseline; navegadores sem essa API (ou sem codec
  suportado) não ativam o assistente. Não há fallback por microfone.
- **Qualidade da IA:** o pipeline foi testado de ponta a ponta com Gemini real em
  duas aulas (uma delas com fórmulas), mas a qualidade ainda varia com a
  transcrição. Transcrições curtas geram cobertura parcial e avisos explícitos.
- **Custo:** cada geração/atualização chama o Gemini. Reutilize o material
  salvo e só regenere quando estiver desatualizado.
- **Banco:** o `dev.db` local já foi migrado. Não rode `prisma db push` de novo
  nele sem necessidade; os backups `prisma/dev.db.bak-*` ficam fora do Git.

## O que NÃO fazer

- Não ativar a flag sem as chaves e sem testar em uma aula.
- Não alterar o comportamento do player com a flag desligada; a UI do assistente
  só aparece com `AI_ASSISTANT_ENABLED="true"`.
- Não usar fallback para modelo pago.
- Não rodar `prisma db push`/migração em produção sem plano de rollback.
- Não commitar chaves; não logar áudio, chaves ou transcrição completa.
- Não remover o lock manualmente sem necessidade — use `releaseLock`/TTL.
- Não regenerar material em massa: cada chamada consome cota do Gemini.

## Como configurar as chaves depois

1. Crie uma chave gratuita na Groq (console.groq.com) e no Google AI Studio.
2. Preencha `GROQ_API_KEY` e `GEMINI_API_KEY` no `.env` do servidor.
3. Confirme `GROQ_MODEL` (`whisper-large-v3` ou `whisper-large-v3-turbo`) e
   `GEMINI_MODEL` (nome do modelo flash-lite disponível na sua conta).
4. Ative `AI_ASSISTANT_ENABLED="true"` e reinicie.
5. No ambiente local o `dev.db` **já está migrado**; em outro ambiente aplique
   o schema (`prisma db push` ou migração) **quando for liberado**. Teste uma
   aula de ponta a ponta antes de liberar o assistente.

## Escopo

O assistente está pronto para uso nas aulas já transcritas, mas continua atrás
de `AI_ASSISTANT_ENABLED`. Antes de liberar para todos os alunos, revise cotas
do Gemini/Groq, armazenamento e o custo de regeneração. Materiais são por aula e
reaproveitados; não há geração por aluno.
