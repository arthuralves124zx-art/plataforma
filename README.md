# Lumina — plataforma privada de estudos

Aplicação web completa para hospedar aulas em vídeo em uma biblioteca privada, com login, progresso por usuário, player próprio com HTTP Range, painel administrativo, importação de vídeos do Telegram via **MTProto** e armazenamento no **Google Drive**.

> Este repositório não contém credenciais de Telegram ou Google. Nenhuma integração é simulada: sem credenciais, o painel informa o que falta e os fluxos ficam prontos para uso real.

---

## 1. Visão geral

### O que está implementado

- Autenticação com sessões em banco, cookies `HttpOnly`/`SameSite`/`Secure` em produção, CSRF, rate limit e senhas Argon2id.
- RBAC: administrador gerencia conteúdo e integrações; estudantes consomem a biblioteca.
- Catálogo: matérias → frentes → módulos → aulas, com ordenação manual dentro de cada frente.
- Player dark próprio: play/pause, seek, buffers, volume, velocidade, tela cheia, atalhos de teclado, “próxima aula” e retomada automática.
- Progresso persistido por usuário (posição, percentual, conclusão) e histórico de visualização.
- Streaming protegido pelo backend em `/api/stream/[lessonId]`, com suporte real a `Range`, `206 Partial Content`, `Content-Range`, `Accept-Ranges` e `HEAD`.
- Google Drive: OAuth 2.0, upload resumable, listagem, cota, verificação real de suporte a `206` e cache local de compatibilidade quando o Drive responde `200`.
- Telegram: login por código SMS/app **ou QR Code** (escaneado pelo celular) com 2FA, resolução de grupos/tópicos, listagem de vídeos e download MTProto.
- Fila de importação persistida em banco: progresso por arquivo, deduplicação por `messageId`, retries, FloodWait, cancelamento, retomada de jobs presos e limpeza de temporários.
- Painel administrativo visual para matérias, módulos, aulas, usuários, tópicos, importações, credenciais e Drive.
- Testes automatizados com Vitest cobrindo auth, RBAC, CSRF, CRUD, progresso, parsing de Range e streaming real.

### Frentes didáticas

Cada módulo pertence a uma frente (`F1`, `F2` ou `F3`) e herda o rótulo da matéria:

- **Física:** F1 Mecânica · F2 Termologia e Ondulatória · F3 Eletricidade e Magnetismo (inclui Física Moderna).
- **Matemática:** F1 Aritmética e Álgebra Básica · F2 Geometria e Trigonometria · F3 Análise e Estatística.
- **Biologia:** F1 Citologia e Bioquímica · F2 Genética, Evolução e Diversidade · F3 Fisiologia, Saúde e Ambiente.
- **Química:** F1 Química Geral e Atomística · F2 Transformações e Cálculos Químicos · F3 Orgânica, Nuclear e Revisão.
- **História:** F1 História do Brasil · F2 História Geral e Contemporânea · F3 Revisão e Estratégia.
- **Linguagens:** F1 Língua, Texto e Interpretação · F2 Mídia, Cultura e Arte · F3 Revisão e ENEM.
- **Redação:** F1 Fundamentos da Redação · F2 Prática e Aperfeiçoamento · F3 Cursos Completos e Revisão.

A frente é um campo do módulo, não uma nova entidade: isso mantém tópicos, importações e progresso vinculados ao mesmo módulo. A ordem exibida é sempre F1 → F2 → F3 e, dentro da frente, básico → avançado. O painel permite alterar a frente e reordenar módulos apenas dentro dela. Para reaplicar o plano de frentes nas matérias novas, use `npm run db:fronts` (ou `npm run db:fronts -- --dry-run`).

### Stack

| Camada | Tecnologia |
| --- | --- |
| Framework | Next.js 15 (App Router, Route Handlers), React 19 |
| Linguagem | TypeScript estrito |
| UI | Tailwind CSS 3, Radix UI, Lucide Icons |
| Banco | SQLite em dev; PostgreSQL recomendado em produção |
| ORM | Prisma 6 |
| Senhas | `@node-rs/argon2` (Argon2id) |
| Criptografia de credenciais | AES-256-GCM (`node:crypto`) |
| Telegram | `teleproto` (fork mantido do GramJS, MTProto) |
| Drive | `googleapis` (OAuth 2.0 + Drive API v3) |
| Testes | Vitest |

---

## 2. Requisitos

- Node.js 20+ (foi validado com Node 26).
- npm.
- Para produção: PostgreSQL, HTTPS e um diretório persistente para cache/temporários.
- Não é necessário Docker, Redis ou ffmpeg para rodar a aplicação. A fila é persistida no próprio banco e o worker roda no processo Node via `instrumentation.ts`.

---

## 3. Instalação local (Windows/PowerShell)

```powershell
cd C:\Users\arthur\Desktop\PROJ
npm install
npx prisma generate
Copy-Item .env.example .env
```

Edite `.env` e gere valores próprios:

```powershell
node -e "const c=require('crypto'); console.log('ENCRYPTION_KEY='+c.randomBytes(32).toString('hex')); console.log('APP_SECRET='+c.randomBytes(32).toString('hex'))"
```

Cole os dois valores no `.env`. Em produção ambos são obrigatórios.

Crie o banco, o catálogo inicial e o primeiro administrador:

```powershell
npm run db:push
npm run db:seed

$env:ADMIN_EMAIL='admin@seu-dominio.com'
$env:ADMIN_PASSWORD='umaSenhaBemForte123'
$env:ADMIN_NAME='Admin'
npm run admin:create

npm run dev
```

Acesse `http://localhost:3000/login`.

> No ambiente de desenvolvimento deste workspace já existem `.env`, `prisma/dev.db`, catálogo inicial e o usuário local `admin@lumina.local`. Em uma instalação nova, execute os comandos acima — não existe senha padrão no código.

### Habilitar login de estudantes

Por padrão apenas administradores entram. Para permitir estudantes:

1. Entre como admin.
2. Vá em **Administração → Conteúdo → Usuários** e crie a conta.
3. No mesmo painel, clique em **Permitir login de estudantes**.
4. O estudante já pode entrar com e-mail e senha.

---

## 4. Variáveis de ambiente

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `DATABASE_URL` | Sim | `file:./dev.db` em dev; `postgresql://...` em produção. |
| `ENCRYPTION_KEY` | Em prod | 64 hex (32 bytes). Cifra sessão Telegram, tokens OAuth e credenciais salvas no painel. |
| `APP_SECRET` | Em prod | Segredo HMAC para `state` OAuth e tokens internos. |
| `APP_URL` | Não | URL pública usada no redirect OAuth. Padrão: `http://localhost:3000`. |
| `TELEGRAM_API_ID` | Não | Pode ser salva cifrada no painel em vez do `.env`. |
| `TELEGRAM_API_HASH` | Não | Pode ser salva cifrada no painel em vez do `.env`. |
| `TELEGRAM_SESSION` | Não | String de sessão já autorizada; o painel salva no banco por padrão. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Não | Podem ser salvas cifradas no painel. |
| `GOOGLE_REDIRECT_URI` | Não | Deve ser igual ao cadastrado no Google Cloud. |
| `GOOGLE_DRIVE_FOLDER_ID` | Não | Pasta destino dos vídeos importados. |
| `STREAM_CACHE_MB` | Não | Limite conceitual do cache local de leitura (padrão `512`). |
| `TELEGRAM_TEMP_DIR` | Não | Diretório de downloads temporários (padrão `storage/telegram`). |
| `STORAGE_DIR` / `CACHE_DIR` | Não | Diretórios de vídeos locais e cache de streaming. |

Nunca exponha estas variáveis ao navegador: apenas `NEXT_PUBLIC_*` seria enviado ao cliente, e este projeto não define nenhuma.

---

## 5. Configuração do Telegram (MTProto)

1. Crie um aplicativo em <https://my.telegram.org/apps> e obtenha **API ID** e **API Hash**.
2. No painel: **Administração → Integrações → Telegram → Conexão MTProto**.
3. Informe API ID/Hash e clique em **Salvar credenciais**. Elas ficam cifradas no banco (AES-256-GCM).
4. Escolha um dos dois fluxos:

   - **Entrar com QR Code (recomendado se o código SMS/app não chega):** clique no botão, abra o Telegram no celular em **Configurações → Dispositivos → Conectar dispositivo** e escaneie o QR exibido. O token é gerado e renderizado localmente, sem serviço externo; o QR é renovado automaticamente. Se a conta tiver 2FA, informe a senha no próprio painel.
   - **Enviar código:** informe o telefone no formato internacional (ex.: `+55 11 99999-9999`) e clique em **Enviar código**. Digite o código recebido no app Telegram e confirme. Se houver verificação em duas etapas, informe a senha.

5. O painel mostra o estado da conexão e permite cancelar um QR em andamento. O status do QR sobrevive a recarregamentos da página enquanto o servidor estiver ativo.
6. A conta precisa ser membro dos supergrupos privados de onde os vídeos serão lidos. A Bot API não é usada em nenhum ponto.

> Se o Telegram responder `FLOOD_WAIT_N`, o painel informa quantos segundos faltam. Não reenvie código nem gere um novo QR antes desse prazo; o QR usa outro método da API, mas os limites de flood da conta devem ser respeitados.

### Tópicos

Em **Adicionar tópico**:

- Nome: rótulo administrativo.
- Link: `https://t.me/c/<id-do-grupo>/<id-do-topico>` ou link de mensagem.
- Matéria e módulo de destino.
- O botão **Testar e listar vídeos** usa MTProto de verdade: resolve o chat, lista tópicos disponíveis e mostra os vídeos encontrados antes de salvar.
- Se a resolução automática falhar, use **ID do tópico (manual)** com um dos IDs listados no preview.

Cada tópico pode então ser importado. A importação cria/atualiza aulas no módulo escolhido, com título a partir da legenda e duração/mimeType reais do documento.

### Fila de importação

- **Administrar → Importações** mostra fase, progresso, arquivos, falhas e tentativas.
- **Cancelar** marca `cancelRequested`; o worker encerra na próxima verificação e cancela itens pendentes.
- **Repetir** reenfileira um job finalizado, limpando apenas os itens daquele job.
- Jobs `running` de um processo encerrado voltam para `queued` na inicialização (`recoverStaleJobs`).
- Deduplicação usa `telegramMessageId` por módulo; **Reforçar** força re-download e reupload.
- Arquivos temporários são removidos em cada tentativa, inclusive após falha.
- FloodWait do Telegram é respeitado com espera limitada a 60 s por tentativa.

---

## 6. Configuração do Google Drive (OAuth 2.0)

1. No Google Cloud Console, habilite a **Google Drive API**.
2. Crie credenciais OAuth do tipo **Aplicativo para desktop** (*Desktop app*).
3. Cadastre como URI de redirecionamento autorizado:
   - `http://localhost:3000/api/admin/drive/callback` em dev.
   - `https://seu-dominio.com/api/admin/drive/callback` em produção.
4. No painel: **Administração → Integrações → Google Drive**.
5. Informe Client ID, Client Secret e, opcionalmente, o ID da pasta. Salve.
6. Clique em **Conectar conta Google** e conclua o consentimento. Tokens são cifrados no banco e atualizados automaticamente quando refreshed.

Escopos solicitados: `drive.file` e `drive.readonly`.

### Streaming e Range

O navegador **nunca** recebe o ID do arquivo no Drive. Ele sempre acessa:

```text
GET  /api/stream/:lessonId
HEAD /api/stream/:lessonId
Range: bytes=1000-1999
```

O backend autentica a sessão, resolve a aula, solicita o byte range ao Drive e devolve:

```http
HTTP/1.1 206 Partial Content
Accept-Ranges: bytes
Content-Range: bytes 1000-1999/65536
Content-Length: 1000
Cache-Control: private, no-store, max-age=0
X-Content-Type-Options: nosniff
```

Se o Drive responder `200` em vez de `206`, o backend faz o download **uma única vez** para `storage/cache`, passa a servir o arquivo localmente e mantém seek funcional. O botão **Verificar suporte a Range** no painel executa uma requisição real `bytes=0-0` e mostra o status obtido.

Para desenvolvimento sem credenciais do Drive:

```powershell
npm run dev:sample-video
```

Isso cria apenas um fixture binário de 64 KiB em `storage/videos/range-fixture.mp4` para validar o protocolo HTTP Range. **Não é conteúdo de curso e não participa da importação real.** Cadastre uma aula manualmente com backend `local` e chave `range-fixture.mp4`.

---

## 7. Segurança

- Senhas Argon2id com salt aleatório; verificação dummy para usuários inexistentes.
- Sessões opacas de 32 bytes; apenas hash SHA-256 é gravado no banco.
- Cookies `HttpOnly`, `SameSite=Lax` e `Secure` quando `APP_URL` usa HTTPS.
- CSRF em todas as mutações; o login exige token obtido antes do POST e valida `Origin`.
- Corpo JSON obrigatório (`application/json`) em rotas de mutação.
- Rate limit por IP, por identificador e global no login (8 tentativas / 15 min por IP+usuário).
- RBAC verificado nas rotas administrativas **e no layout das páginas `/admin*`**.
- Painel administrativo retorna 404 para alunos; troca de senha revoga sessões antigas.
- Credenciais de integração cifradas em repouso; nunca enviadas ao cliente.
- `state` OAuth aleatório, cookie `HttpOnly`, validado no callback.
- `Cache-Control: private, no-store` nos vídeos; download exige sessão válida.
- `resolveInside()` bloqueia path traversal em arquivos locais/cache.
- Validação de entrada com Zod em todas as rotas de mutação.
- `robots: noindex` e cadastro público fechado por padrão.

---

## 8. Rotas principais

### Páginas

| Rota | Finalidade |
| --- | --- |
| `/login` | Entrar |
| `/dashboard` | Retomar estudos, estatísticas e atividade |
| `/materias`, `/materias/:slug` | Catálogo e matéria |
| `/modulos/:id` | Lista de aulas do módulo |
| `/assistir/:id` | Player e aulas do módulo |
| `/busca` | Busca de aulas, módulos e matérias |
| `/progresso` | Histórico e progresso |
| `/admin` | Visão geral administrativa |
| `/admin/conteudo` | CRUD e ordenação de conteúdo/usuários |
| `/admin/integracoes` | Telegram, Drive e fila de importação |

### API

| Método | Rota | Uso |
| --- | --- | --- |
| `POST` | `/api/auth/login` | Login |
| `POST` | `/api/auth/logout` | Encerrar sessão |
| `GET` | `/api/auth/me`, `/api/auth/csrf` | Sessão e CSRF |
| `GET` | `/api/catalog`, `/api/dashboard`, `/api/search` | Leitura autenticada |
| `GET` | `/api/lessons/:id` | Detalhe da aula + progresso |
| `POST` | `/api/progress` | Salvar posição/conclusão |
| `GET`, `HEAD` | `/api/stream/:lessonId` | Streaming com Range |
| `POST/PATCH/DELETE` | `/api/admin/subjects`, `/modules`, `/lessons`, `/users` | CRUD RBAC |
| `POST` | `/api/admin/reorder` | Ordenação |
| `POST` | `/api/admin/settings` | Login de estudantes |
| `GET/POST` | `/api/admin/telegram/config`, `/auth`, `/topics`, `/jobs` | MTProto e fila |
| `GET/POST` | `/api/admin/drive/config`, `/connect`, `/callback`, `/status`, `/verify-range` | OAuth e Drive |

---

## 9. Scripts

| Comando | Descrição |
| --- | --- |
| `npm run dev` | Servidor de desenvolvimento |
| `npm run build` | Build de produção |
| `npm start` | Servir build de produção |
| `npm run typecheck` | TypeScript sem emit |
| `npm test` | Suíte Vitest |
| `npm run db:push` | Sincronizar schema com o banco |
| `npm run db:generate` | Gerar Prisma Client |
| `npm run db:seed` | Catálogo inicial (Física e Matemática) |
| `npm run admin:create` | Criar/alterar administrador via `ADMIN_EMAIL` e `ADMIN_PASSWORD` |
| `npm run dev:sample-video` | Fixture técnica para teste de Range |

---

## 10. Testes

```powershell
npm run typecheck
npm test
npm run build
```

A suíte usa um banco SQLite isolado (`prisma/test.db`), recriado no setup, e um fixture determinístico de 64 KiB. Ela valida:

- login válido/inválido, cookies e rate limit;
- bloqueio de estudante em rota admin e ausência de CSRF;
- configuração de login de estudantes desativada/ativada;
- criação de matéria, módulo e aula e persistência da ordem;
- salvamento e retomada de progresso;
- streaming `200`, `206`, `Content-Range`, sufixo, range aberto, `416`, `HEAD` e autenticação;
- parsing de ranges, links do Telegram, slugs e criptografia.

Para validação manual do player, use uma aula com storage `local` apontando para `range-fixture.mp4`; o player fará requisições Range reais contra `/api/stream/:id`.

---

## 11. Produção

Para publicar 24/7 com Docker + Caddy + SQLite persistente, siga **[DEPLOY.md](./DEPLOY.md)** (inclui HTTPS automático, backup do banco e checklist do que é preciso da sua parte).

Para migrar o banco para PostgreSQL:

1. Instale um PostgreSQL e crie banco/usuário.
2. Em `prisma/schema.prisma`, troque `provider = "sqlite"` por `provider = "postgresql"`.
3. Defina `DATABASE_URL="postgresql://usuario:senha@host:5432/lumina"` no `.env`.
4. Como a troca de provider não reaproveita o SQLite, gere uma migration inicial em um ambiente limpo:

   ```powershell
   npx prisma migrate dev --name init
   npx prisma db seed
   ```

5. No servidor de produção:

   ```powershell
   npx prisma migrate deploy
   npm run build
   npm start
   ```

Checklist de deploy:

- `APP_URL` com HTTPS e `GOOGLE_REDIRECT_URI` correspondente.
- `ENCRYPTION_KEY` e `APP_SECRET` definitivos e preservados entre deploys.
- Proxy configurado para não bufferizar `/api/stream/*` (nginx: `proxy_buffering off;`).
- Diretórios `storage/cache` e `storage/telegram` persistentes e graváveis.
- Backup do banco e das credenciais cifradas.
- Processo Node único ou múltiplo com banco compartilhado: o worker usa `globalThis` para evitar duplicatas no mesmo processo; em múltiplas réplicas, cada processo executará o polling, mas jobs são travados por status `running` e recuperados após restart.

---

## 12. Solução de problemas

| Sintoma | Causa provável | Ação |
| --- | --- | --- |
| “Acesso restrito a administradores” ao entrar como estudante | Login de estudantes desativado | Admin → Conteúdo → Usuários → ativar opção |
| “Google Drive não configurado” | Client ID/Secret não informados | Admin → Integrações → Drive → salvar credenciais |
| Callback OAuth volta com `invalid_state` | Cookie de state expirado ou URI divergente | Conferir `GOOGLE_REDIRECT_URI` e tentar novamente |
| “Conta Telegram não conectada” | Sessão ausente/expirada | Admin → Integrações → Telegram → refazer login |
| Grupo inacessível | Conta não é membro ou link errado | Entrar no grupo com a conta autorizada e testar o link novamente |
| Vídeo com “Importação pendente” | Aula sem `driveFileId`/arquivo local | Rodar importação ou cadastrar arquivo no admin |
| Seek não funciona no Drive | Drive respondeu `200` ao Range | Verificar com **Verificar suporte a Range**; o cache local deve ser ativado automaticamente |
| `ENCRYPTION_KEY deve conter 64 caracteres` | Valor inválido no `.env` | Gerar 32 bytes em hex com o comando da seção 3 |

---

## 13. Estrutura

```text
prisma/schema.prisma            Modelos de dados
prisma/seed.ts                  Catálogo inicial
scripts/                        Admin e fixture de teste
src/app/(app)/                  Páginas autenticadas
src/app/login/                  Login
src/app/api/                    Route Handlers
src/components/                 UI (shell, player, admin, forms)
src/lib/auth.ts                 Sessões, CSRF, RBAC
src/lib/storage/                Local + Drive + abstração de streaming
src/lib/telegram/client.ts      MTProto
src/lib/importer/worker.ts      Fila persistida
src/instrumentation.ts          Inicialização do worker
tests/                          Testes de integração e unitários
```

Licença: uso privado. Não remova as verificações de autenticação nem exponha IDs do Drive ao cliente.
