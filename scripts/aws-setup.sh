#!/usr/bin/env bash
# Atalho para AWS EC2 com Ubuntu: o usuário SSH padrão é "ubuntu".
# Uso: sudo bash scripts/aws-setup.sh seu-dominio.com
set -euo pipefail

APP_USER="${APP_USER:-ubuntu}"
export APP_USER

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$SCRIPT_DIR/gcp-setup.sh" "$@"
