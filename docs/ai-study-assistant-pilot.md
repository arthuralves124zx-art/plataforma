# Assistente de estudos — piloto IA

Piloto **desligado por padrão**, restrito a **5 aulas**. Com a flag desligada, o
player, o catálogo e o fluxo atual ficam idênticos: todas as rotas do assistente
respondem `404` e nenhum áudio é enviado. Toda a implementação é aditiva: 4
modelos novos no Prisma, rotas novas em `/api/ai/*`, o componente
`src/components/ai-study-assistant.tsx` e um pacote isolado em `src/lib/ai/`.

> Estado atual: a UI já está integrada ao player (ativação com consentimento,
> transcrição ao vivo, abas de resumo/conceitos/fórmulas/flashcards e
> "Continuar transcrição" para aulas parciais). O banco de desenvolvimento já
> foi migrado; não é preciso rodar `prisma db push` de novo no `dev.db`.

## Arquitetura

```
AiStudyAssistant (client)
   │  POST /api/ai/transcript/start            → reserva lock + sessão (não chama IA)
   │  POST /api/ai/transcript/chunk  (× N)     → Groq Whisper (HTTPS, server-side)
   │  POST /api/ai/transcript/finish           → Gemini generateContent (1 chamada)
   ▼
src/app/api/ai/**  ── requireUser + requireCsrf + feature flag
   │
src/lib/ai/
   ├─ groq.ts     transcribeChunk()   fetch nativo, FormData, timeout 30s
   ├─ gemini.ts   generateStudyMaterial() fetch nativo, JSON estruturado
   ├─ store.ts    helpers Prisma (transcript, segments, material, lock)
   ├─ limits.ts   rate limit em memória + concorrência
   ├─ schemas.ts  Zod (entrada + formato do material)
   └─ flags.ts    assertAiAssistantEnabled()
```

- **Transcrição**: o componente captura o áudio do `<video>` via
  `captureStream()` + `MediaRecorder` e envia chunks de ~30s (`AI_CHUNK_SEC`) em
  `audioBase64` JSON. Cada chunk vira um segmento com `seq`, `startSec`,
  `endSec` e texto. Pausar o vídeo pausa o envio; seek descarta o trecho em
  andamento.
- **Resumo**: uma única chamada ao Gemini ao final, usando **somente** a
  transcrição. Se a chave não existir, o material fica `pending` e a transcrição
  `partial` — nunca `completed` sem material.
- **Sem WebSocket, sem streaming de áudio no servidor, sem nova dependência.**
- **Isolamento**: `lessonId`/`transcriptId` são referências lógicas, sem FK em
  `Lesson`, para permitir remover o piloto sem migração destrutiva.

## Interface

O card "Assistente de Estudos" aparece no player de quem tem a flag ligada.
Fluxo: consentimento → ativação → transcrição ao vivo → "Encerrar e gerar
material" (ou fim do vídeo) → material em abas. Quando o `GET` inicial encontra
uma transcrição `partial`, o card mostra os trechos já salvos e oferece
"Continuar transcrição"; a UI avisa que os novos trechos serão **adicionados**
sem apagar os antigos. Se o navegador não tiver `MediaRecorder`,
`captureStream()` ou um codec aceito, o botão de ativação fica desabilitado com
uma explicação.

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
  "transcript": { "text": "...", "coverage": [{ "start": 0, "end": 30 }], "...": "..." },
  "segments": [{ "seq": 0, "startSec": 0, "endSec": 30, "text": "...", "isFinal": true }],
  "material": null
}
```

Sem registro: `{ "status": "idle", "transcript": null, "segments": [], "material": null }`.

### `POST /api/ai/transcript/start`

Corpo: `{ "lessonId": "...", "language": "pt-BR" }` (language opcional).
Se transcrição **e** material já estiverem `completed`, responde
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

Corpo: `{ "lessonId": "...", "sessionId": "..." }`. Marca `finalizing`, chama
`generateContent` com `responseMimeType: application/json` e prompt rígido em
PT-BR (uso exclusivo da transcrição, sem inventar). Salva
`LessonStudyMaterial` `completed` e a transcrição `completed`; libera o lock.

Sem chave/transcrição vazia: `200` com `{ "status": "partial", "reason": ... }`,
material `pending` e lock liberado. Falha do Gemini: material `pending`/`failed`,
transcrição `partial`/`failed`, lock liberado, erro `502`/`429`/`504`.

### `GET /api/ai/material?lessonId=...`

Retorna `{ "status": "completed", "material": { ... } }` apenas quando o material
está `completed`. Caso contrário `{ "status": "idle|pending|...", "material": null }`.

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
em falhas. `LessonStudyMaterial.status`: `pending → generating → completed`, ou
`failed`.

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
- **Sem teste real de Groq/Gemini neste ambiente:** os testes cobrem os clientes
  HTTP com `fetch` mockado; a qualidade/latência reais das chaves e dos modelos
  ainda precisam ser validadas manualmente em uma aula.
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
- Não usar o assistente em mais de 5 aulas neste piloto.

## Como configurar as chaves depois

1. Crie uma chave gratuita na Groq (console.groq.com) e no Google AI Studio.
2. Preencha `GROQ_API_KEY` e `GEMINI_API_KEY` no `.env` do servidor.
3. Confirme `GROQ_MODEL` (`whisper-large-v3` ou `whisper-large-v3-turbo`) e
   `GEMINI_MODEL` (nome do modelo flash-lite disponível na sua conta).
4. Ative `AI_ASSISTANT_ENABLED="true"` e reinicie.
5. No ambiente local o `dev.db` **já está migrado**; em outro ambiente aplique
   o schema (`prisma db push` ou migração) **quando for liberado**. Teste uma
   aula de ponta a ponta antes de habilitar as 5.

## Escopo do piloto

Máximo de **5 aulas**. O piloto serve para validar custo/qualidade de
transcrição e resumo; qualquer expansão exige revisão de cotas, limites e
armazenamento.
