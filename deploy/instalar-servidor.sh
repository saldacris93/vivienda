#!/bin/bash
# Instalación inicial del VPS (Ubuntu 24.04) — ejecutar UNA sola vez como root.
#   bash instalar-servidor.sh vivienda.construccionesgyd.co
# Instala Node 22, Caddy (HTTPS automático), firewall, servicio systemd y
# respaldo nocturno. Después de esto, publicar con deploy/desplegar.ps1.
set -euo pipefail

DOMINIO="${1:?Uso: bash instalar-servidor.sh <dominio>  (ej. vivienda.construccionesgyd.co)}"

echo "── [1/6] Paquetes base ──"
apt-get update -y
apt-get install -y curl ca-certificates gnupg ufw sqlite3

echo "── [2/6] Node.js 22 ──"
if ! command -v node >/dev/null || [[ "$(node -v)" != v22* ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "── [3/6] Caddy (HTTPS automático con Let's Encrypt) ──"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

echo "── [4/6] Usuario y directorios ──"
id -u vivienda &>/dev/null || useradd -r -m -d /opt/vivienda -s /usr/sbin/nologin vivienda
mkdir -p /opt/vivienda/{backend,frontend,respaldos}
chown -R vivienda:vivienda /opt/vivienda

echo "── [5/6] Servicio systemd + Caddy + respaldo ──"
cat > /etc/systemd/system/vivienda-api.service <<'UNIT'
[Unit]
Description=API Mejoramiento de Vivienda
After=network.target

[Service]
User=vivienda
WorkingDirectory=/opt/vivienda/backend
ExecStart=/usr/bin/node src/index.js
Environment=PORT=8787
Restart=always
RestartSec=3
# Endurecimiento básico
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/opt/vivienda/backend/data
ProtectHome=true

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/caddy/Caddyfile <<CADDY
${DOMINIO} {
  encode zstd gzip

  handle /api/* {
    reverse_proxy 127.0.0.1:8787
  }

  handle {
    root * /opt/vivienda/frontend
    try_files {path} /index.html
    file_server
  }
}
CADDY

cat > /opt/vivienda/respaldo.sh <<'BACKUP'
#!/bin/bash
# Respaldo nocturno: copia consistente de la BD + fotos. Conserva 14 días.
set -euo pipefail
cd /opt/vivienda
FECHA=$(date +%F)
mkdir -p respaldos/tmp-$FECHA
sqlite3 backend/data/vivienda.db ".backup respaldos/tmp-$FECHA/vivienda.db"
cp -r backend/data/fotos respaldos/tmp-$FECHA/ 2>/dev/null || true
tar czf respaldos/vivienda-$FECHA.tar.gz -C respaldos/tmp-$FECHA .
rm -rf respaldos/tmp-$FECHA
ls -t respaldos/vivienda-*.tar.gz | tail -n +15 | xargs -r rm --
BACKUP
chmod +x /opt/vivienda/respaldo.sh
chown vivienda:vivienda /opt/vivienda/respaldo.sh
echo '30 2 * * * vivienda /opt/vivienda/respaldo.sh' > /etc/cron.d/vivienda-respaldo

echo "── [6/6] Firewall y arranque ──"
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
systemctl daemon-reload
systemctl enable vivienda-api caddy
systemctl restart caddy

echo ""
echo "✔ Servidor listo. Siguiente paso, desde tu PC:"
echo "    .\\deploy\\desplegar.ps1 -Servidor root@IP_DEL_VPS"
echo "  (el servicio vivienda-api arrancará con el primer despliegue)"
