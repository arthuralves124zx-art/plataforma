<#
  Build no PC + envio do .next pronto para o S9/Termux (nunca compila no celular).

  Uso:
    powershell -File deploy/termux/push-from-pc.ps1                # build + deploy
    powershell -File deploy/termux/push-from-pc.ps1 -SkipBuild     # usa .next atual
    powershell -File deploy/termux/push-from-pc.ps1 -HostName 192.168.0.5 -Port 8022
#>
[CmdletBinding()]
param(
  [string]$HostName = "192.168.0.5",
  [int]$Port = 8022,
  [string]$User = "u0_a304",
  [string]$KeyPath = "$env:USERPROFILE\.ssh\lumina_vps_ed25519",
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $repo

$tarball = Join-Path $env:TEMP "opencode\luminn-next.tar.gz"
$remoteTar = "/data/data/com.termux/files/home/luminn-next.tar.gz"
$remoteDir = "/data/data/com.termux/files/home/deploy/termux"

if (-not $SkipBuild) {
  Write-Host "== build no PC ==" -ForegroundColor Cyan
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "build falhou" }
}

if (-not (Test-Path ".next\BUILD_ID")) { throw ".next/BUILD_ID não encontrado; rode sem -SkipBuild" }

Write-Host "== empacotando ==" -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path (Split-Path $tarball) | Out-Null
Remove-Item $tarball -Force -ErrorAction SilentlyContinue
tar -czf $tarball --exclude=.next/cache --exclude=.next/types --exclude=.next/trace --exclude=.next/diagnostics .next
if ($LASTEXITCODE -ne 0) { throw "tar falhou" }
"BUILD_ID=$((Get-Content .next\BUILD_ID).Trim()) · pacote=$([math]::Round((Get-Item $tarball).Length/1MB,1)) MB"

$sshArgs = @(
  "-i", $KeyPath, "-p", "$Port",
  "-o", "BatchMode=yes", "-o", "ConnectTimeout=15",
  "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=NUL",
  "-o", "LogLevel=ERROR"
)
$scpArgs = @(
  "-i", $KeyPath, "-P", "$Port",
  "-o", "BatchMode=yes", "-o", "ConnectTimeout=15",
  "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=NUL",
  "-o", "LogLevel=ERROR"
)

Write-Host "== enviando para $HostName ==" -ForegroundColor Cyan
& ssh @sshArgs "$User@$HostName" "mkdir -p $remoteDir"
if ($LASTEXITCODE -ne 0) { throw "ssh falhou ao preparar $remoteDir" }

& scp @scpArgs $tarball "$User@$HostName`:$remoteTar"
if ($LASTEXITCODE -ne 0) { throw "scp do build falhou" }

& scp @scpArgs "deploy\termux\deploy-prebuilt.sh" "$User@$HostName`:$remoteDir/deploy-prebuilt.sh"
if ($LASTEXITCODE -ne 0) { throw "scp do script de deploy falhou" }

Write-Host "== deploy no S9 ==" -ForegroundColor Cyan
& ssh @sshArgs "$User@$HostName" "sed -i 's/\r$//' $remoteDir/deploy-prebuilt.sh; chmod +x $remoteDir/deploy-prebuilt.sh; bash $remoteDir/deploy-prebuilt.sh $remoteTar"
if ($LASTEXITCODE -ne 0) { throw "deploy remoto falhou (veja a saída acima)" }

Write-Host "== validando https ==" -ForegroundColor Cyan
try {
  $r = Invoke-WebRequest -UseBasicParsing "https://luminn.stream/api/health" -TimeoutSec 20
  Write-Host "https=$($r.StatusCode) $($r.Content)" -ForegroundColor Green
} catch {
  Write-Warning "https falhou: $($_.Exception.Message)"
}
