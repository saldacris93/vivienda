# PWA de Mejoramiento de Vivienda

Aplicación web progresiva **offline-first** para gestionar proyectos de mejoramiento de vivienda en campo: contratos, viviendas, propietarios, ubicación GPS, bitácora de avances con fotos y entregas.

La propuesta técnica completa está en [PROPUESTA_TECNICA.md](PROPUESTA_TECNICA.md).

## Estructura

```
backend/    API Node.js (Hono) + SQLite (desarrollo) — puerto 8787
  schema.postgres.sql   DDL para producción (PostgreSQL/Supabase)
  data/                 base de datos SQLite y fotos subidas (se crea sola)
frontend/   PWA React + Vite + TypeScript — puerto 5173
```

## Cómo ejecutar (desarrollo)

Requisitos: Node.js 22+ (probado con 24).

```bash
# Terminal 1 — API
cd backend
npm install
npm start
```

```bash
# Terminal 2 — PWA
cd frontend
npm install
npm run dev
```

Abrir http://localhost:5173. El dev server proxya `/api` hacia el backend (puerto 8787). Si el puerto 5173 está ocupado, Vite acepta otro vía la variable `PORT`.

Pruebas del motor de sincronización (idempotencia, last-write-wins, FKs, rechazos, ubicación vigente, pull incremental):

```bash
cd backend
npm test
```

Para producción del frontend: `npm run build` genera `frontend/dist/` con el Service Worker (la PWA instalable con soporte offline completo). Nota: el Service Worker solo se activa en el build, no en `npm run dev`.

## Qué hace

- **Offline-first**: todo se guarda primero en IndexedDB (Dexie). El indicador de la barra superior muestra los cambios pendientes; al recuperar señal se sincronizan solos (o al tocarlo).
- **Sin duplicados**: los UUID se generan en el dispositivo y el servidor hace upserts idempotentes (`ON CONFLICT (id) DO UPDATE ... WHERE excluded.updated_at > actual`). Reintentar jamás duplica. Si editas un registro mientras un lote está en vuelo, la edición se conserva en cola y viaja en el siguiente ciclo.
- **Nada se pierde en silencio**: los cambios que el servidor rechaza (código duplicado, referencias rotas) quedan registrados y el indicador muestra "N rechazados"; también avisa si el reloj del dispositivo está desfasado más de 5 minutos respecto al servidor.
- **GPS sin internet**: la captura usa el chip GPS del teléfono (satelital). Se guarda historial: la captura original y cada ajuste manual del marcador en el mapa (Leaflet + OpenStreetMap, sin API de pago). Los tiles de zonas visitadas quedan cacheados.
- **Panel de supervisión** (solo administradores, 📊 en la barra): mapa general con todas las viviendas coloreadas por estado, filtros por contrato y estado, informe por contrato con avance promedio y **exportación a Excel** (.xlsx generado en el dispositivo, sin dependencias). Trabaja sobre los datos sincronizados, así que también sirve sin señal.
- **Fotos económicas**: se comprimen en el navegador a WebP (~250 KB máx., 1600 px) antes de guardarse; se suben en cola después de los datos estructurados.

## Usuarios y seguridad

La API exige sesión: cada operario entra con usuario y contraseña **una sola vez con internet** y recibe un token de 30 días; después la app trabaja offline sin pedir la clave. Si el token vence, los datos locales quedan intactos y solo se pide reingresar cuando haya señal.

- Primer arranque: se crea el usuario **admin / admin123** — ⚠ **cambiar la contraseña antes de exponer a internet**:

```bash
cd backend
node scripts/usuario.mjs password admin
```

- Crear operarios (genera contraseña aleatoria y la muestra una vez):

```bash
node scripts/usuario.mjs crear jperez "Juan Pérez"
```

- Otras acciones: `node scripts/usuario.mjs listar | desactivar <usuario>`.

Las contraseñas se guardan con scrypt (sal aleatoria) y los tokens van firmados con HMAC-SHA256 (secreto autogenerado en `backend/data/secret.key` o variable `TOKEN_SECRET`).

## Despliegue en VPS propio (Hostinger) — RECOMENDADO

Todo (PWA + API + base de datos + fotos) queda en un solo servidor bajo tu dominio, con HTTPS automático y respaldo nocturno. Destino: `https://vivienda.construccionesgyd.co`.

**Una sola vez:**

1. Comprar el VPS (KVM 1 basta) con **Ubuntu 24.04**. Anotar la IP.
2. En el DNS del dominio (hPanel → Dominios → DNS): crear registro **A** con nombre `vivienda` apuntando a la IP del VPS.
3. Subir y ejecutar el instalador (desde PowerShell en este proyecto):

```bash
scp deploy/instalar-servidor.sh root@IP_DEL_VPS:/tmp/ ; ssh root@IP_DEL_VPS "bash /tmp/instalar-servidor.sh vivienda.construccionesgyd.co"
```

Eso instala Node 22, Caddy (HTTPS solo con Let's Encrypt), firewall, el servicio `vivienda-api` (arranca solo tras reinicios) y el respaldo nocturno (2:30 am, conserva 14 días en `/opt/vivienda/respaldos`).

**Cada vez que quieras publicar cambios:**

```bash
powershell -File deploy/desplegar.ps1 -Servidor root@IP_DEL_VPS
```

**Después del primer despliegue** (en `ssh root@IP_DEL_VPS`):

```bash
cd /opt/vivienda/backend && sudo -u vivienda node scripts/usuario.mjs password admin && sudo -u vivienda node scripts/usuario.mjs crear jperez "Juan Pérez"
```

Como frontend y API comparten dominio, no se necesita `VITE_API_URL` ni CORS especial.

## Despliegue alternativo gratuito (GitHub Pages + Render)

La PWA se publica sola en GitHub Pages con cada push a `main` ([.github/workflows/deploy.yml](.github/workflows/deploy.yml)):

1. Crear el repositorio en GitHub (público, requerido para Pages gratis) y hacer push.
2. En el repo: **Settings → Pages → Source: GitHub Actions**.
3. Backend en [Render.com](https://render.com): **New → Blueprint**, conectar el repo (detecta [render.yaml](render.yaml)) — o New → Web Service con raíz `backend/`.
4. En el repo: **Settings → Secrets and variables → Actions → Variables**, crear `API_URL` con la URL de Render (ej. `https://vivienda-api.onrender.com`) y relanzar el workflow.

La app queda en `https://<usuario>.github.io/<repo>/`, instalable en el teléfono y **funcional offline** (HTTPS activa el Service Worker, la cámara y el GPS en móviles).

> ⚠️ **Render free tiene disco efímero**: la base SQLite y las fotos se pierden al redesplegar o reiniciar el servicio. Sirve para pilotos y demos. Para datos reales, migrar a PostgreSQL (Supabase) + almacenamiento de objetos — ver la tabla siguiente.

## Paso a producción (bajo costo)

| Pieza | Desarrollo (este repo) | Producción |
|---|---|---|
| Base de datos | SQLite (`backend/data/`) | PostgreSQL con `backend/schema.postgres.sql` (Supabase free tier o VPS) |
| Fotos | Disco local (`backend/data/fotos/`) | Cloudflare R2 con URLs prefirmadas |
| Hosting PWA | `npm run dev` | Cloudflare Pages (gratis) sirviendo `frontend/dist/` |
| API | `npm start` local | El mismo código Hono en un VPS ($5/mes) o adaptado a Supabase Edge Functions |

## Pendientes conocidos (fuera del MVP)

- Adaptador PostgreSQL del backend (el SQL ya es compatible en un ~95%).
- Subida a R2 real con URLs prefirmadas (hoy las fotos van al disco del backend).
- Pre-descarga de tiles del municipio para zonas nunca visitadas (plugin leaflet.offline).
