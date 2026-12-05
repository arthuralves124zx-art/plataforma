#!/data/data/com.termux/files/usr/bin/bash
#
# Deploy da Lumina no S9/Termux SEM compilar no aparelho.
#
# O build é feito no PC (`npm run build` em Windows) e chega aqui como
# `.next` empacotado. Compilar dentro do Termux/proot consome RAM e CPU
# demais e é o que faz o Android matar o Termux — este script nunca chama
# `next build`.
#
# Uso (no Termux, fora do proot):
#   bash $HOME/deploy/termux/deploy-prebuilt.sh [caminho-do-tar.gz]
#
# Padrão do tarball: $HOME/luminn-next.tar.gz
#
# Etapas: para o serviço -> git reset para origin/main -> instala dependências
# novas (heap limitado) -> regenera o Prisma se o schema mudou -> troca o
# `.next` (guarda o anterior em `.next.prev-deploy`) -> prisma db push ->
# db:fronts -> sobe o serviço -> valida /api/health (rollback se falhar).
#
# O banco de dados NÃO é tocado por este script: `prisma db push` só aplica
# mudanças aditivas de schema. Progresso de aluno, atividades e notas ficam
# intactos.

set -uo pipefail

ROOTFS=${ROOTFS:-$PREFIX/var/lib/proot-distro/containers/ubuntu/rootfs}
APP=${APP:-$ROOTFS/root/lumina}
TARBALL=${1:-$HOME/luminn-next.tar.gz}
SVDIR=${SVDIR:-$PREFIX/var/service}
export SVDIR
HEALTH_URL=${HEALTH_URL:-http://127.0.0.1:3000/api/health}
NODE_HEAP=${NODE_HEAP:-768}

log() { printf '\n== %s ==\n' "$*"; }
die() { printf 'ERRO: %s\n' "$*" >&2; exit 1; }
mem() { free -m | awk 'NR==2 {printf "RAM livre: %s MB | swap livre: ", $4} NR==3 {printf "%s MB\n", $4}'; }

[ -f "$TARBALL" ] || die "tarball não encontrado: $TARBALL"
[ -d "$APP" ] || die "repo não encontrado: $APP"

# O `sv down` manda TERM no processo do proot, mas o proot não repassa ao
# Next: o servidor continua respondendo. Se isso acontecer, encerra o proot
# (que tem --kill-on-exit) para garantir a troca segura do `.next`.
stop_lumina() {
  sv down lumina >/dev/null 2>&1 || true
  for _ in $(seq 1 8); do
    curl -fsS -m 2 "$HEALTH_URL" >/dev/null 2>&1 || return 0
    sleep 1
  done

  # O proot não repassa o TERM do runit ao Next. Encerra o Next pelo nome;
  # o padrão `[n]ext-server` não casa com esta própria linha de comando.
  log "sv down não encerrou; enviando TERM ao next-server"
  pkill -TERM -f '[n]ext-server' 2>/dev/null || true
  for _ in $(seq 1 6); do
    curl -fsS -m 2 "$HEALTH_URL" >/dev/null 2>&1 || return 0
    sleep 1
  done

  log "next-server não saiu; encerrando à força"
  pkill -KILL -f '[n]ext-server' 2>/dev/null || true
  pkill -KILL -f '[b]ash /root/_run_app.sh' 2>/dev/null || true
  for _ in $(seq 1 8); do
    curl -fsS -m 2 "$HEALTH_URL" >/dev/null 2>&1 || return 0
    sleep 1
  done
  return 1
}

log "parando lumina"
stop_lumina || die "não foi possível parar a lumina; build não foi trocado"
mem

log "atualizando código (origin/main)"
PREV_HEAD=$(git -C "$APP" rev-parse HEAD)
git -C "$APP" fetch --quiet origin main || die "git fetch falhou"
git -C "$APP" reset --hard --quiet origin/main || die "git reset falhou"
HEAD_NOW=$(git -C "$APP" rev-parse --short HEAD)
printf 'HEAD=%s (antes %s)\n' "$HEAD_NOW" "$(printf '%.7s' "$PREV_HEAD")"

# Só instala/gera quando o commit mudou esses arquivos — evita RAM e tempo
# desnecessários em deploys que só mexem em código.
changed() {
  ! git -C "$APP" diff --quiet "$PREV_HEAD" HEAD -- "$1" 2>/dev/null
}

deps_changed=0
if [ "$PREV_HEAD" != "$HEAD_NOW" ] && { changed package.json || changed package-lock.json; }; then
  deps_changed=1
  log "instalando dependências (heap ${NODE_HEAP} MB, sem scripts nativos)"
  proot-distro login ubuntu -- bash -lc \
    "cd /root/lumina && export PATH=/root/node22/bin:\$PATH && NODE_OPTIONS=--max-old-space-size=$NODE_HEAP npm install --no-audit --no-fund --ignore-scripts" \
    || die "npm install falhou"
  mem
fi

schema_changed=0
if changed prisma/schema.prisma; then
  schema_changed=1
fi

# `--ignore-scripts` acima pula o postinstall do @prisma/client; gerar sempre
# que dependências ou schema mudaram garante o client correto para o banco.
if [ "$deps_changed" = "1" ] || [ "$schema_changed" = "1" ]; then
  log "regenerando cliente Prisma (heap ${NODE_HEAP} MB)"
  proot-distro login ubuntu -- bash -lc \
    "cd /root/lumina && export PATH=/root/node22/bin:\$PATH && NODE_OPTIONS=--max-old-space-size=$NODE_HEAP ./node_modules/.bin/prisma generate" \
    || die "prisma generate falhou"
  mem
fi

log "guardando build anterior"
rm -rf "$APP/.next.prev-deploy"
if [ -d "$APP/.next" ]; then mv "$APP/.next" "$APP/.next.prev-deploy"; fi

restore_previous_build() {
  [ -d "$APP/.next.prev-deploy" ] || return 0
  rm -rf "$APP/.next"
  cp -a "$APP/.next.prev-deploy" "$APP/.next"
}

log "extraindo build pré-compilado"
mkdir -p "$APP/.next"
tar -xzf "$TARBALL" -C "$APP" || {
  restore_previous_build
  die "falha ao extrair o tarball"
}

if [ ! -s "$APP/.next/BUILD_ID" ]; then
  log "BUILD_ID ausente — restaurando build anterior"
  restore_previous_build
  die "build enviado está incompleto"
fi
printf 'BUILD_ID=%s\n' "$(cat "$APP/.next/BUILD_ID")"

log "schema do banco (aditivo, sem apagar dados)"
proot-distro login ubuntu -- bash -lc \
  'cd /root/lumina && set -a && . ./.env.production && set +a && export PATH=/root/node22/bin:$PATH && ./node_modules/.bin/prisma db push --skip-generate' \
  || { restore_previous_build; sv up lumina >/dev/null 2>&1 || true; die "prisma db push falhou"; }

log "aplicando frentes didáticas"
proot-distro login ubuntu -- bash -lc \
  'cd /root/lumina && set -a && . ./.env.production && set +a && export PATH=/root/node22/bin:$PATH && npm run db:fronts' \
  || printf 'AVISO: db:fronts falhou (app continua no ar)\n'

log "subindo lumina"
sv up lumina >/dev/null 2>&1 || die "sv up lumina falhou"

log "aguardando /api/health"
ok=0
for _ in $(seq 1 30); do
  if curl -fsS -m 3 "$HEALTH_URL" >/dev/null 2>&1; then ok=1; break; fi
  sleep 2
done

if [ "$ok" = "1" ]; then
  printf '\nOK: lumina respondendo em %s\n' "$HEALTH_URL"
  curl -sS -m 5 "$HEALTH_URL"; echo
  exit 0
fi

log "health falhou — rollback para o build anterior"
stop_lumina || true
restore_previous_build
sv up lumina >/dev/null 2>&1 || true
tail -n 40 "$HOME/logs/lumina/current" 2>/dev/null
die "lumina não respondeu em $HEALTH_URL"
