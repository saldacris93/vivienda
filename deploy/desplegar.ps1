# Despliegue desde Windows al VPS.
#   .\deploy\desplegar.ps1 -Servidor root@IP_DEL_VPS
# Compila la PWA, sube backend + frontend por SSH y reinicia el servicio.
# Requiere el cliente OpenSSH de Windows (incluido en Windows 10/11).
param(
  [Parameter(Mandatory = $true)]
  [string]$Servidor
)

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot

Write-Host '── [1/4] Compilando la PWA ──' -ForegroundColor Green
Push-Location (Join-Path $raiz 'frontend')
try {
  npm run build
  if ($LASTEXITCODE -ne 0) { throw 'La compilación falló' }
} finally { Pop-Location }

Write-Host '── [2/4] Empaquetando ──' -ForegroundColor Green
$paquete = Join-Path $env:TEMP 'vivienda-deploy.tar.gz'
if (Test-Path $paquete) { Remove-Item $paquete }
tar -czf $paquete -C $raiz `
  backend/src backend/scripts backend/package.json backend/package-lock.json `
  backend/schema.postgres.sql -C (Join-Path $raiz 'frontend') dist

Write-Host '── [3/4] Subiendo al servidor ──' -ForegroundColor Green
scp $paquete "${Servidor}:/tmp/vivienda-deploy.tar.gz"
if ($LASTEXITCODE -ne 0) { throw 'Fallo la subida (¿SSH configurado?)' }

Write-Host '── [4/4] Instalando y reiniciando ──' -ForegroundColor Green
$comandoRemoto = @'
set -e
mkdir -p /opt/vivienda/deploy-tmp
tar xzf /tmp/vivienda-deploy.tar.gz -C /opt/vivienda/deploy-tmp
# Backend: código nuevo, datos intactos (data/ nunca se toca)
rm -rf /opt/vivienda/backend/src /opt/vivienda/backend/scripts
cp -r /opt/vivienda/deploy-tmp/backend/* /opt/vivienda/backend/
cd /opt/vivienda/backend && npm ci --omit=dev
# Frontend: reemplazo atómico
rm -rf /opt/vivienda/frontend-nueva
mv /opt/vivienda/deploy-tmp/dist /opt/vivienda/frontend-nueva
rm -rf /opt/vivienda/frontend-vieja
[ -d /opt/vivienda/frontend ] && mv /opt/vivienda/frontend /opt/vivienda/frontend-vieja
mv /opt/vivienda/frontend-nueva /opt/vivienda/frontend
rm -rf /opt/vivienda/frontend-vieja /opt/vivienda/deploy-tmp /tmp/vivienda-deploy.tar.gz
chown -R vivienda:vivienda /opt/vivienda
systemctl restart vivienda-api
systemctl --no-pager --lines=5 status vivienda-api
'@
# Quitar retornos de carro de Windows: bash en el VPS solo entiende LF.
ssh $Servidor ($comandoRemoto -replace "`r", '')
if ($LASTEXITCODE -ne 0) { throw 'Fallo el despliegue remoto' }

Write-Host ''
Write-Host '✔ Despliegue completo.' -ForegroundColor Green
