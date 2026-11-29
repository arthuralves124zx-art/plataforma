# Publicar na AWS (EC2)

Sim, a Lumina roda na AWS: é a mesma VPS Ubuntu com SQLite persistente. A diferença está no **“grátis”**.

## Quanto é grátis hoje (nov/2026)

- **Contas novas:** plano Free por **6 meses**, com US$ 100 imediatos e até US$ 100 extras em tarefas. O account é suspenso ao fim dos 6 meses se você não migrar para o plano pago. **Na maioria dos cadastros não é pedido cartão** — só pode ser solicitado para verificação de identidade.
- **Contas criadas antes de 15/07/2025:** 750 h/mês de `t2.micro`/`t3.micro` por 12 meses.
- Depois do periodo gratuito, `t3.micro` custa cerca de **US$ 7,59/mês** + ~US$ 2,40/mês do disco de 30 GB (cerca de US$ 10/mês).
- Se o seu requisito é **sempre gratuito**, Google Cloud (`e2-micro`) e Oracle (`A1.Flex`) continuam sendo melhores. A AWS hoje é grátis por 6 meses.

## 1. Criar a conta

1. Abra **https://aws.amazon.com/free** → **Create a free account**.
2. Preencha e-mail, dados e telefone (verificação por SMS). Não me envie nada disso.
3. Em **Billing → Budgets**, crie um orçamento/alarme para ser avisado antes de qualquer cobrança.
4. Escolha a região **us-east-1 (N. Virginia)** — costuma ser a mais barata.

## 2. Chave SSH

A chave já está no seu PC:

```powershell
ssh -i C:\Users\arthur\.ssh\lumina_vps_ed25519 ubuntu@IP_DA_VM
```

Chave pública (use no EC2 e no GitHub):

```text
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGHEumumfRmdIsxV6DJTtC2kEbAVR14YI040Ce8TnLUV lumina
```

- **EC2 → Key Pairs → Import key pair**: cole a chave acima, nome `lumina`.
- **GitHub → Settings → Deploy keys → Add deploy key**: cole a mesma chave e marque **Read only**.

> Na AWS o usuário SSH da imagem Ubuntu é **`ubuntu`**, independente do nome da chave.

## 3. Criar a instância

**EC2 → Instances → Launch instance:**

- Imagem: **Ubuntu 24.04 LTS** (selo *Free tier eligible*)
- Tipo: **t3.micro** (1 GB RAM; se não estiver disponível, `t2.micro`)
- Disco: 30 GB gp3
- Key pair: `lumina`
- **Network settings**: libere **SSH (22) somente para o seu IP**, **HTTP (80)** e **HTTPS (443)** para `0.0.0.0/0`
- Depois crie um **Elastic IP** e associe à instância — é grátis enquanto a instância estiver rodando e evita que o IP mude.

## 4. Instalar

No seu PC:

```powershell
ssh -i C:\Users\arthur\.ssh\lumina_vps_ed25519 ubuntu@IP_DA_VM
```

Na VM:

```bash
sudo mkdir -p /opt/lumina && sudo chown ubuntu:ubuntu /opt/lumina
cd /opt/lumina
git clone git@github.com:arthuralves124zx-art/plataforma.git .
cp .env.production.example .env.production
nano .env.production
```

Preencha `APP_URL`, `DOMAIN` e gere duas chaves novas com `openssl rand -hex 32`. Os caminhos de banco/vídeos já vêm no exemplo.

No Cloudflare, crie o registro `A` do domínio apontando para o **Elastic IP**, primeiro como **DNS only** (nuvem cinza). Depois:

```bash
sudo bash scripts/aws-setup.sh seu-dominio.com
```

O script faz swap de 1 GB, instala Node/Caddy, compila, cria o serviço `systemd`, configura HTTPS e agenda o backup diário.

## 5. Verificar e finalizar

```bash
curl https://seu-dominio.com/api/health
# {"ok":true}

cd /opt/lumina
set -a; . ./.env.production; set +a
npm run db:seed
ADMIN_EMAIL=voce@exemplo.com ADMIN_PASSWORD='SenhaBemForte123' npm run admin:create
```

Depois que o HTTPS funcionar, você pode ligar o proxy laranja do Cloudflare em **Full (strict)**.

Backups ficam em `/opt/lumina/data/backups/` com retenção de 14 dias — guarde uma cópia fora da AWS.

Para atualizar:

```bash
cd /opt/lumina
node scripts/backup-db.mjs
git pull
NODE_OPTIONS=--max-old-space-size=1536 npm run build
sudo systemctl restart lumina
```
