#!/bin/sh
set -eu

# Diretórios persistidos em ./data no host.
mkdir -p /data/db /data/storage/videos /data/storage/cache /data/storage/telegram /data/backups

# Aplica o schema no banco persistente (sem apagar dados).
npx prisma db push --skip-generate

exec "$@"
