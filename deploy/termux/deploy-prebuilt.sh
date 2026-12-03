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
# Etapas: para o serviço -> git reset para origin/main -> troca o `.next`
# (guarda o anterior em `.next.prev-deploy`) -> prisma db push -> db:fronts
# -> sobe o serviço -> valida /api/health (rollback do build se falhar).

set -uo pipefail

ROOTFS=${ROOTFS:-$PREFIX/var/lib/proot-distro/containers/ubuntu/rootfs}
APP=${APP:-$ROOTFS/root/lumina}
TARBALL=${1:-$HOME/luminn-next.tar.gz}
SVDIR=${SVDIR:-$PREFIX/var/service}
HEALTH_URL=${HEALTH_URL:-http://127.0.0.1:3000/api/health}

log() { printf '\n== %s ==\n' "$*"; }
die() { printf 'ERRO: %s\n' "$*" >&2; exit 1; }

[ -f "$TARBALL" ] || die "tarball não encontrado: $TARBALL"
[ -d "$APP" ] || die "repo não encontrado: $APP"

log "parando lumina"
sv down lumina >/dev/null 2>&1 || true
sleep 1

log "atualizando código (origin/main)"
git -C "$APP" fetch --quiet origin main || die "git fetch falhou"
git -C "$APP" reset --hard --quiet origin/main || die "git reset falhou"
printf 'HEAD=%s\n' "$(git -C "$APP" rev-parse --short HEAD)"

log "guardando build anterior"
rm -rf "$APP/.next.prev-deploy"
if [ -d "$APP/.next" ]; then mv "$APP/.next" "$APP/.next.prev-deploy"; fi

log "extraindo build pré-compilado"
mkdir -p "$APP/.next"
tar -xzf "$TARBALL" -C "$APP" || die "falha ao extrair o tarball"

if [ ! -s "$APP/.next/BUILD_ID" ]; then
  log "BUILD_ID ausente — restaurando build anterior"
  rm -rf "$APP/.next"
  [ -d "$APP/.next.prev-deploy" ] && mv "$APP/.next.prev-deploy" "$APP/.next"
  die "build enviado está incompleto"
fi
printf 'BUILD_ID=%s\n' "$(cat "$APP/.next/BUILD_ID")"

log "schema do banco"
proot-distro login ubuntu -- bash -lc \
  'cd /root/lumina && export PATH=/root/node22/bin:$PATH && ./node_modules/.bin/prisma db push --skip-generate' \
  || die "prisma db push falhou"

log "aplicando frentes didáticas"
proot-distro login ubuntu -- bash -lc \
  'cd /root/lumina && export PATH=/root/node22/bin:$PATH && npm run db:fronts' \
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
sv down lumina >/dev/null 2>&1 || true
if [ -d "$APP/.next.prev-deploy" ]; then
  rm -rf "$APP/.next"
  cp -a "$APP/.next.prev-deploy" "$APP/.next"
  sv up lumina >/dev/null 2>&1 || true
fi
tail -n 40 "$HOME/logs/lumina/current" 2>/dev/null
die "lumina não respondeu em $HEALTH_URL"
