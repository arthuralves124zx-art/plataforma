# Deploy no S9 (Termux) sem compilar no celular

O S9 serve `https://luminn.stream` rodando o Next em `:3000` dentro do proot
(Ubuntu) e expondo isso pelo `cloudflared`. Ele tem pouca RAM: **`next build`
no aparelho derruba o Termux** (o Android mata o processo).

Regra: **o build é feito no PC e enviado pronto.**

## Do PC (Windows), um comando

```powershell
pwsh -File deploy/termux/push-from-pc.ps1
```

O script:

1. roda `npm run build` no PC (pule com `-SkipBuild` se `.next` já está pronto);
2. empacota só o necessário (sem `.next/cache`, `types`, `trace`);
3. envia o pacote e o script de deploy para o S9;
4. no S9: para o `lumina`, faz `git reset --hard origin/main`, troca o `.next`,
   roda `prisma db push`, `npm run db:fronts`, sobe o serviço e valida
   `http://127.0.0.1:3000/api/health` (com rollback automático do build).

Requisitos: SSH do S9 no ar e o Termux com wake-lock.

## No S9 (manual, se precisar)

```bash
# recebeu o tarball em ~/luminn-next.tar.gz
bash $HOME/deploy/termux/deploy-prebuilt.sh
```

## Por que nunca `next build` no aparelho

- O build do Next abre vários workers Node e passa de 1 GB de RSS; o Android
  mata o Termux por pressão de memória e/ou pelo limite de processos filhos.
- O app em produção (`next start`) usa uma fração disso e convive bem.

Se um dia for inevitável compilar no aparelho, use limite de heap e mantenha o
Termux em primeiro plano com o aparelho carregando:

```bash
proot-distro login ubuntu -- bash -lc \
  'export PATH=/root/node22/bin:$PATH; export NODE_OPTIONS=--max-old-space-size=1024; cd /root/lumina; npm run build'
```

## Sincronizar conteúdo de uma matéria (Drive)

O vídeo nunca é copiado para o aparelho: fica no Google Drive e o servidor
streama por Range. O que precisa existir no banco de produção são as aulas e
PDFs com `driveFileId`.

1. Confirme que o Drive está conectado no painel (`/admin/integracoes`). Token
   expirado responde `invalid_grant` e derruba **todos** os vídeos, não só os
   novos.
2. Exporte o conteúdo do banco local (read-only):

```powershell
npx tsx --env-file=.env --env-file=.env.local scripts/export-subject-content.ts calculo.json
```

3. Envie o JSON e aplique no servidor dentro do proot, com heap limitado:

```bash
proot-distro login ubuntu -- bash -lc \
  'cd /root/lumina && set -a && . ./.env.production && set +a && export PATH=/root/node22/bin:$PATH && NODE_OPTIONS=--max-old-space-size=512 ./node_modules/.bin/tsx scripts/apply-subject-content.ts calculo.json'
```

O script é idempotente: casa matéria por `slug`, módulo por `(subjectId, slug)`,
aula/PDF por `(moduleId, telegramMessageId)` e religa aulas de exemplo à
aula-mãe. Nunca apaga registros e não toca em usuários, progresso ou questões.

## Serviços (runit no Termux)

```bash
export SVDIR=$PREFIX/var/service
sv status $SVDIR/*     # sshd, ssh-agent, cloudflared, lumina
sv up lumina           # subir
sv down lumina         # parar
sv restart lumina      # reiniciar
tail -f ~/logs/lumina/current
```

## Sobrevivência do Termux

- `.termux/boot/00-lumina-start.sh` sobe wake-lock, `runsvdir`, `sshd`,
  `cloudflared` e `lumina` quando o Termux inicia.
- `.termux/keepalive.sh` (iniciado pelo boot) reafirma o wake-lock e
  reergue `sshd`/`runsvdir` a cada 60 s.
- Não desabilite apps de sistema para “liberar RAM”; force parada só em apps
  que você não usa e mantenha o Termux sem restrição de bateria.
