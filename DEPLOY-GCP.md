# Publicar na Google Cloud (Always Free)

> Alternativas: **[Oracle ARM Always Free](./DEPLOY.md)** (2 OCPUs/12 GB) e **[AWS](./DEPLOY-AWS.md)** (t3.micro, 6 meses de créditos no plano novo).

Guia para o **e2-micro sempre gratuito** (0,25 vCPU / 1 GB RAM) em regiões dos EUA. O Google pede cartão, mas o uso dentro dos limites abaixo não é cobrado.

> A Lumina precisa de **um processo contínuo** e de SQLite em disco persistente. Isso funciona aqui. Cloudflare Pages/Workers não funcionariam sem reescrita.

**Atalho:** depois de clonar o repositório e preencher `.env.production`, rode `sudo bash scripts/gcp-setup.sh seu-dominio.com`. O script faz swap, instala Node/Caddy, compila, cria o serviço systemd, configura HTTPS e o backup diário. As etapas 3 a 8 abaixo são o equivalente manual.

## 0. Criar a conta

1. Acesse **https://cloud.google.com/free** → **Começar gratuitamente**.
2. Use uma conta Google, preencha dados e informe o cartão. O Google faz uma autorização temporária de US$ 0 a US$ 1 — não é cobrança.
3. O trial dá **US$ 300 por 90 dias**. Antes dos 90 dias, clique em **Ativar** no console para virar conta paga. Você **continua sem pagar** enquanto usar só o Free Tier, mas precisa da conta ativa para não perder a VM.
4. Crie um **orçamento/alerta** em *Cloud Billing → Orçamentos* para ser avisado antes de qualquer cobrança.
5. Regiões com e2-micro gratuito: `us-central1` (Iowa), `us-east1` (Carolina do Sul), `us-west1` (Oregon). Escolha uma dessas.

Não me envie dados de cartão, CPF ou códigos.

## 1. Chave SSH e deploy key

A chave já foi gerada no seu PC:

```powershell
ssh -i C:\Users\arthur\.ssh\lumina_vps_ed25519 lumina@IP_DA_VM
```

Chave pública (também usada para o GitHub):

```text
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGHEumumfRmdIsxV6DJTtC2kEbAVR14YI040Ce8TnLUV lumina
```

No GitHub, abra **Settings → Deploy keys → Add deploy key**, cole essa chave e marque **Read only**. Isso permite clonar o repositório privado na VM sem token.

> O comentário `lumina` no final da chave define o usuário SSH criado pelo Google Cloud.

## 2. Criar a VM

No console: **Compute Engine → Instâncias → Criar instância**.

- Nome: `lumina`
- Região: `us-central1` (ou `us-east1` / `us-west1`)
- Tipo de máquina: **e2-micro**
- Disco de boot: **Ubuntu 24.04 LTS**, 30 GB (padrão)
- Rede: marque **Permitir tráfego HTTP e HTTPS**
- Segurança → Chaves SSH: cole a chave pública acima
- Clique em **Criar**

Depois copie o **IP externo** da instância.

## 3. Preparar o servidor

Conecte por SSH e rode:

```bash
sudo apt update && sudo apt upgrade -y

# 1 GB de RAM é pouco para o build do Next.js: adiciona swap.
sudo fallocate -l 1G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git caddy
```

## 4. Baixar o código

```bash
sudo mkdir -p /opt/lumina
sudo chown $USER:$USER /opt/lumina
cd /opt/lumina
git clone git@github.com:arthuralves124zx-art/plataforma.git .
chmod +x docker-entrypoint.sh scripts/build.mjs
npm ci
NODE_OPTIONS=--max-old-space-size=1536 npm run build
```

## 5. Configurar ambiente e banco

```bash
cd /opt/lumina
cp .env.production.example .env.production
nano .env.production
```

Preencha:

- `APP_URL=https://seu-dominio.com`
- `DOMAIN=seu-dominio.com`
- `ENCRYPTION_KEY` e `APP_SECRET` com **novos** valores (`openssl rand -hex 32`, dois fois)
- `DATABASE_URL=file:/opt/lumina/data/db/lumina.db`
- `STORAGE_DIR=/opt/lumina/data/storage/videos`
- `CACHE_DIR=/opt/lumina/data/storage/cache`
- `TELEGRAM_TEMP_DIR=/opt/lumina/data/storage/telegram`

Se quiser aproveitar o banco atual, envie-o antes:

```powershell
scp C:\Users\arthur\Desktop\PROJ\prisma\dev.db lumina@IP_DA_VM:/tmp/lumina.db
```

```bash
mkdir -p /opt/lumina/data/db /opt/lumina/data/storage/videos /opt/lumina/data/storage/cache /opt/lumina/data/storage/telegram /opt/lumina/data/backups
cp /tmp/lumina.db /opt/lumina/data/db/lumina.db
```

Se começar limpo, deixe o entrypoint criar o schema no primeiro start (passo 6). O `.env.production` fica fora do Git, então um `git pull` nunca apaga nada disso.

## 6. Serviço da aplicação

```bash
sudo tee /etc/systemd/system/lumina.service > /dev/null <<'EOF'
[Unit]
Description=Lumina
After=network.target

[Service]
Type=simple
User=lumina
WorkingDirectory=/opt/lumina
EnvironmentFile=/opt/lumina/.env.production
Environment=NODE_ENV=production
Environment=PORT=3000
ExecStart=/usr/bin/npm start -- -p 3000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now lumina
sudo journalctl -u lumina -f
```

O endpoint de saúde deve responder localmente:

```bash
curl http://127.0.0.1:3000/api/health
# {"ok":true}
```

## 7. HTTPS com Caddy

No Cloudflare, crie o registro `A` apontando para o IP da VM, inicialmente como **DNS only** (nuvem cinza). Depois que o HTTPS funcionar, você pode ligar o proxy laranja em **Full (strict)**.

```bash
sudo tee /etc/caddy/Caddyfile > /dev/null <<'EOF'
seu-dominio.com {
	reverse_proxy 127.0.0.1:3000 {
		header_up X-Real-IP {client_ip}
		header_up X-Forwarded-For {client_ip}
		flush_interval -1
	}
}
EOF

sudo systemctl enable --now caddy
sudo systemctl reload caddy
curl https://seu-dominio.com/api/health
```

Se começou limpo, crie o admin:

```bash
cd /opt/lumina
set -a; . ./.env.production; set +a
npm run db:seed
ADMIN_EMAIL=voce@exemplo.com ADMIN_PASSWORD='UmaSenhaBemForte123' npm run admin:create
```

## 8. Backup automático

```bash
crontab -e
```

Adicione:

```cron
0 3 * * * cd /opt/lumina && set -a; . ./.env.production; set +a; /usr/bin/node scripts/backup-db.mjs >> /var/log/lumina-backup.log 2>&1
```

Backups ficam em `/opt/lumina/data/backups/` com retenção de 14 dias. Guarde uma cópia fora da VM.

## 9. Atualizar

```bash
cd /opt/lumina
git pull
NODE_OPTIONS=--max-old-space-size=1536 npm run build
sudo systemctl restart lumina
```

Antes de atualizar: `node scripts/backup-db.mjs`.

## 10. Atenção aos limites gratuitos

- **1 e2-micro por mês**, 30 GB de disco padrão e 1 GB de saída (América do Norte) por mês.
- O worker de importação e o cache de vídeo ficam no mesmo disco — configure `STREAM_CACHE_MB=256` ou menos para não estourar.
- Se o tráfego crescer, a VM pode ficar lenta; nesse momento vale subir para e2-small (pago) ou migrar para uma Oracle ARM gratuita maior.
