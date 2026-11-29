#!/usr/bin/env bash
# Configura automaticamente a VM Google Cloud (Ubuntu 24.04, e2-micro).
# Uso: sudo bash scripts/gcp-setup.sh seu-dominio.com
set -euo pipefail

DOMAIN="${1:-}"
APP_USER="${APP_USER:-lumina}"
APP_DIR="${APP_DIR:-/opt/lumina}"
# Build do Next.js estoura 768 MB na etapa de type-check em máquinas de 1 GB;
# com swap ativo, 1536 MB funciona. Sobrescreva com BUILD_HEAP se precisar.
BUILD_HEAP="${BUILD_HEAP:-1536}"

if [[ -z "$DOMAIN" ]]; then
  echo "Uso: sudo bash scripts/gcp-setup.sh seu-dominio.com"
  exit 1
fi
if [[ ! -f "$APP_DIR/.env.production" ]]; then
  echo "ERRO: preencha $APP_DIR/.env.production antes de rodar este script."
  exit 1
fi
if ! id "$APP_USER" >/dev/null 2>&1; then
  echo "ERRO: usuário $APP_USER não existe. Conecte com a chave SSH cujo comentário é '$APP_USER'."
  exit 1
fi

echo "==> Swap de 1 GB (e2-micro tem apenas 1 GB de RAM)"
if ! grep -q '/swapfile' /proc/swaps 2>/dev/null; then
  fallocate -l 1G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=1024 status=none
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> Dependências"
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
apt-get install -y git caddy

echo "==> Diretórios persistentes"
for dir in db storage/videos storage/cache storage/telegram backups; do
  install -d -o "$APP_USER" -g "$APP_USER" "$APP_DIR/data/$dir"
done
touch /var/log/lumina-backup.log
chown "$APP_USER:$APP_USER" /var/log/lumina-backup.log

echo "==> Instalar dependências, aplicar schema e compilar"
sudo -u "$APP_USER" -H bash -c "
  set -e
  cd '$APP_DIR'
  npm ci
  set -a; . ./.env.production; set +a
  npx prisma db push --skip-generate
  if [ "${SKIP_BUILD:-0}" = "1" ]; then
    echo \"Build ignorado: usando .next enviado para a VM\"
  else
    NODE_OPTIONS=--max-old-space-size=$BUILD_HEAP npm run build
  fi
"

echo "==> Serviço systemd"
cat > /etc/systemd/system/lumina.service <<EOF
[Unit]
Description=Lumina
After=network.target

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$APP_DIR/.env.production
Environment=NODE_ENV=production
Environment=PORT=3000
ExecStart=/usr/bin/npm start -- -p 3000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

echo "==> Caddy (HTTPS automático)"
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	reverse_proxy 127.0.0.1:3000 {
		header_up X-Real-IP {client_ip}
		header_up X-Forwarded-For {client_ip}
		flush_interval -1
	}
}
EOF

echo "==> Backup diário"
backup_line="0 3 * * * cd $APP_DIR && set -a; . ./.env.production; set +a; /usr/bin/node scripts/backup-db.mjs >> /var/log/lumina-backup.log 2>&1"
tmp_cron="$(mktemp)"
crontab -u "$APP_USER" -l 2>/dev/null | grep -v 'scripts/backup-db.mjs' > "$tmp_cron" || true
echo "$backup_line" >> "$tmp_cron"
crontab -u "$APP_USER" "$tmp_cron"
rm -f "$tmp_cron"

systemctl daemon-reload
systemctl enable --now lumina caddy
systemctl reload caddy

sleep 3
echo "==> Verificação"
curl -fsS http://127.0.0.1:3000/api/health || echo "AVISO: app ainda iniciando; veja 'sudo journalctl -u lumina -f'"
echo
echo "Pronto. Acesse https://$DOMAIN/login"
