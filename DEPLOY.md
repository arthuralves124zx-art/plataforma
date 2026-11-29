# Colocar a Lumina online 24/7

Este guia usa **uma VPS com Docker + Caddy (HTTPS automático) + SQLite em volume persistente**.
O app foi feito para **um único processo longo** (worker de importação, rate limit em memória e SQLite local), então **não use Vercel, Cloudflare Pages/Workers ou outro serverless** sem migrar o banco. Cloudflare pode servir apenas como DNS/proxy na frente da VPS — não para hospedar a aplicação.

Se o cadastro na Oracle falhar, há o **[guia para Google Cloud Always Free](./DEPLOY-GCP.md)** (e2-micro, 1 GB RAM) e o **[guia para AWS](./DEPLOY-AWS.md)** (t3.micro, grátis por 6 meses no plano novo). Ambos mantêm SQLite persistente.

Se você publicar por uma plataforma que faz build automático direto do GitHub: o build já funciona sem segredos (`npm run build` usa valores temporários só para compilar). Em **runtime**, porém, `ENCRYPTION_KEY`, `APP_SECRET`, `APP_URL` e um **volume persistente** continuam obrigatórios. Sem volume persistente o SQLite volta ao estado inicial a cada deploy.

## Antes de começar — o que é “VPS gratuita”

Não existe VPS gratuita séria sem verificação de identidade/cartão. As opções reais mais usadas são:

- **Oracle Cloud Always Free (ARM, Ubuntu 24.04)** — recomendada: **2 OCPUs ARM e 12 GB de RAM** (limite atual do Always Free), sem cobrança enquanto respeitar os limites. Exige cadastro e cartão para verificação.
- **Google Cloud e2-micro (região elegível)** — gratuito sempre dentro do limite; também exige cartão para cadastro.
- **DuckDNS + domínio gratuito** — se você não quiser comprar domínio, dá para usar `seudominio.duckdns.org` apontando para o IP da VPS. O Caddy emite HTTPS para esse domínio normalmente.

Se você me passar o **IP da VPS, usuário SSH e acesso** (ou fizer as etapas abaixo e me mandar o output), eu consigo executar a instalação e a validação remotely. **Não cole senhas ou chaves no chat** — preencha os arquivos diretamente no servidor.

## 0. Criar a conta Oracle Cloud (se ainda não tem)

1. Acesse **https://www.oracle.com/cloud/free/** e clique em **Start for free**.
2. Use um e-mail válido, aceite os termos e preencha nome/telefone/endereço. O telefone é usado para verificação por SMS.
3. Informe um **cartão de crédito** apenas para verificação de identidade. Enquanto você ficar dentro do Always Free não há cobrança; pode aparecer uma autorização temporária, que é estornada.
4. **Escolha a home region com cuidado:** ela não pode ser mudada depois, e os recursos gratuitos só podem ser criados nela. São Paulo (`sa-saopaulo-1`) dá menos latência no Brasil; Ashburn/Phoenix costumam ter mais capacidade livre. Não há região que garanta disponibilidade sempre.
5. Após confirmar o e-mail, entre em **https://cloud.oracle.com** e aceite os termos do console.

Depois crie a máquina:

6. Menu **☰ → Compute → Instances → Create instance**.
7. Nome: `lumina`. Imagem: **Ubuntu 24.04** (selo *Always Free eligible*).
8. Shape: **VM.Standard.A1.Flex** com **2 OCPUs e 12 GB** de memória (limite gratuito atual). Disco de boot: 50 GB basta.
9. Em **SSH keys**, gere uma chave localmente (`ssh-keygen -t ed25519 -C lumina-vps`) e cole só a **chave pública** (`.pub`), ou deixe a Oracle gerar e baixe a privada. **Nunca cole a chave privada no chat.**
10. Clique em **Create**. Se aparecer `Out of host capacity`, é falta de capacidade gratuita na região: tente em outros horários ou dias. Isso é comum.

Depois de criada, anote o **IP público** e libere as portas 80/443 na **Security List** da VCN (além do `ufw` da etapa 1). Aí volte para o passo 2 deste guia.

### Dúvidas do questionário anterior, em linguagem simples

- **Domínio** = o endereço do site, tipo `www.seusite.com.br` ou `lumina.duckdns.org`. Sem ele, o site abre só pelo IP e sem HTTPS.
- **Credenciais externas** = os “logins de serviço” usados para trazer vídeos automaticamente: conta Google (Drive/YouTube) e conta Telegram. Sem elas, a plataforma continua funcionando com as aulas que já estão no banco; apenas a importação nova não funciona.
- **E-mail/SMTP** = hoje o app não envia e-mail; não é necessário para publicar.

### Se seu domínio estiver no Cloudflare

Use o Cloudflare apenas para apontar o domínio para o IP da VPS. Deixe o registro `A` como **DNS only** (nuvem cinza) enquanto o Caddy emite o certificado; depois você pode ligar o proxy laranja com SSL em **Full (strict)**. Não tente rodar a Lumina em Cloudflare Pages/Workers: lá não existe disco persistente para o SQLite nem processo Node contínuo para o worker de importação.

---

## 1. Preparar a VPS

 Na VPS (Ubuntu 24.04):

```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

> Na Oracle Cloud, libere as portas 80/443 também na **Security List** da subnet (além do `ufw`).

## 2. Enviar o projeto para a VPS via GitHub

O `.gitignore` já impede que `.env`, banco, backups e cache subam. O repositório pode ser **público**: não há segredos nele.

No seu computador (uma única vez, depois de criar o repositório vazio no GitHub):

```powershell
cd C:\Users\arthur\Desktop\PROJ
git remote add origin https://github.com/arthuralves124zx-art/plataforma.git
git push -u origin main
```

Se o GitHub pedir login, use **GitHub Desktop** (login pelo navegador) ou um **Personal Access Token** digitado no prompt do Windows — nunca cole senha/token no chat.

Na VPS:

```bash
sudo apt install -y git
sudo mkdir -p /opt/lumina
sudo chown $USER:$USER /opt/lumina
cd /opt/lumina
git clone https://github.com/arthuralves124zx-art/plataforma.git .
chmod +x docker-entrypoint.sh
```

Como o repositório é **privado**, o clone na VPS vai pedir autenticação. Use um **Personal Access Token** com acesso de leitura ao repositório, digitado no próprio servidor quando o Git perguntar a senha — nunca cole o token no chat. Outra opção é gerar uma **deploy key** SSH na VPS e adicioná-la em *Settings → Deploy keys* do GitHub (marque como somente leitura).

Para atualizações futuras: `cd /opt/lumina && git pull && docker compose up -d --build`.
O `git pull` **não** apaga `.env.production`, `data/` nem o banco — eles ficam fora do Git.

## 3. Configurar secrets e domínio

```bash
cd /opt/lumina
cp .env.production.example .env.production
nano .env.production
```

Preencha:

- `APP_URL` e `DOMAIN` com o domínio que aponta para o IP da VPS (ex.: `lumina.seudominio.com`).
- `ENCRYPTION_KEY` e `APP_SECRET` com valores **novos**, gerados assim:

```bash
openssl rand -hex 32   # execute duas vezes: uma para cada chave
```

- Se ainda não tiver domínio, use `DOMAIN=:80` e `APP_URL=http://SEU_IP` temporariamente. Depois troque para o domínio; o Caddy emitirá HTTPS sozinho.

## 4. Banco de dados

Você tem duas opções:

**A) Aproveitar o banco atual (catálogo, alunos e anotações já existentes).**
Copie `prisma/dev.db` do seu computador para `/opt/lumina/data/db/lumina.db` na VPS antes de subir o Docker:

```powershell
scp C:\Users\arthur\Desktop\PROJ\prisma\dev.db ubuntu@SEU_IP:/tmp/lumina.db
```

```bash
mkdir -p /opt/lumina/data/db
cp /tmp/lumina.db /opt/lumina/data/db/lumina.db
```

**B) Começar limpo.** Não copie nada; o entrypoint cria o schema vazio no primeiro boot. Depois rode o seed e crie o admin (passo 6).

## 5. Subir

As chaves precisam estar disponíveis também no **build** (o Next.js valida secrets ao gerar as páginas). Carregue o `.env.production` no shell antes do compose:

```bash
cd /opt/lumina
set -a; . ./.env.production; set +a
docker compose up -d --build
docker compose ps
docker compose logs -f app
```

Repita esse carregamento sempre que rodar `docker compose up -d --build`; os comandos `docker compose exec` já usam as variáveis dentro do container.

O endpoint público de saúde deve responder:

```bash
curl https://lumina.seudominio.com/api/health
# {"ok":true}
```

Acesse `https://lumina.seudominio.com/login`.

## 6. Primeiro acesso (somente se começou limpo)

```bash
cd /opt/lumina
docker compose exec -T app npm run db:seed
docker compose exec -T app env ADMIN_EMAIL=voce@exemplo.com ADMIN_PASSWORD='UmaSenhaBemForte123' npm run admin:create
```

Depois entre no painel administrativo e configure Telegram/Google Drive se quiser importar aulas.

## 7. Backup automático do SQLite

Crie o cron na VPS (o script usa `VACUUM INTO`, seguro com o app rodando):

```bash
crontab -e
```

Adicione (ajuste o caminho se não for `/opt/lumina`):

```cron
0 3 * * * cd /opt/lumina && docker compose exec -T app node scripts/backup-db.mjs >> /var/log/lumina-backup.log 2>&1
```

Os backups ficam em `/opt/lumina/data/backups/` com retenção de 14 dias (`BACKUP_KEEP_DAYS`).
**Importante:** esses backups contêm hashes de senha e credenciais cifradas. Guarde uma cópia fora da VPS (outro servidor, Google Drive, S3 etc.).

Restaurar:

```bash
cd /opt/lumina
docker compose stop app
cp data/backups/lumina-AAAA-MM-DD...db data/db/lumina.db
docker compose start app
```

## 8. Atualizações e rotina

```bash
cd /opt/lumina
git pull
set -a; . ./.env.production; set +a
docker compose up -d --build
docker compose logs -f app caddy
```

Antes de atualizar, rode um backup manual:

```bash
docker compose exec -T app node scripts/backup-db.mjs
```

## 9. O que foi reforçado antes da publicação

- Painel `/admin*` agora retorna 404 para qualquer aluno (antes vazava e-mails e configurações).
- Login exige token CSRF obtido antes do POST; `Origin` cross-site e bodies que não sejam JSON são rejeitados; logout também exige CSRF.
- Rate limit de login por IP, por identificador e global, sem confiar em `X-Forwarded-For` enviado pelo cliente (o Caddy sobrescreve `X-Real-IP`).
- Cookies `Secure` quando `APP_URL` começa com `https://`; HSTS, CSP e headers de isolamento em produção.
- Senhas com parâmetros Argon2 explícitos e hash dummy de mesmo custo (sem timing oracle).
- Troca de senha e desativação de alunos revogam sessões; cache de streaming respeita `STREAM_CACHE_MB`.
- Segredos dev-only não são aceitos fora de dev/test; `.env.production`, `backups/` e `*.bak` estão no `.gitignore`.

## 10. O que eu preciso de você

1. **GitHub:** crie o repositório vazio e me passe só a URL pública (se já estiver logado no GitHub neste computador, eu faço o push).
2. **VM:** IP + usuário SSH (e chave/senha preenchidas por você no servidor, não no chat).
3. **Domínio:** um domínio próprio ou subdomínio DuckDNS apontando para o IP (registro A).
4. **Banco:** quer subir com o banco atual ou começar limpo?
5. **Admin:** e-mail e senha forte para a conta administradora (se começar limpo).
6. **Integrações:** quer que eu configure Drive/Telegram depois? Se sim, você precisa fazer o login OAuth/QR no painel (eu não tenho essas contas).
7. **Firewall/Security List:** portas 80 e 443 liberadas na VPS e no provedor.

Com esses itens, eu consigo finalizar a publicação e testar o site online.
