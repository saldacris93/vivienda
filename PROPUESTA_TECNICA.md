# Propuesta Técnica — PWA de Gestión de Proyectos de Mejoramiento de Vivienda

**Enfoque:** Offline-First · Bajo Costo · Geolocalización sin APIs de pago
**Fecha:** 2026-08-02

---

## 1. Stack Tecnológico Optimizado en Costos

### 1.1 Resumen del stack

| Capa | Tecnología | Costo |
|---|---|---|
| Frontend PWA | **React 18 + Vite + TypeScript** (vite-plugin-pwa / Workbox) | $0 |
| Almacenamiento local | **IndexedDB vía Dexie.js** | $0 |
| Mapas | **Leaflet.js + OpenStreetMap** (tiles gratuitos) | $0 |
| Compresión de fotos | **browser-image-compression** → WebP en el cliente | $0 |
| Backend API | **Node.js + Hono/Fastify** (liviano) o **Supabase** (BaaS) | $0 – $5/mes |
| Base de datos | **PostgreSQL 16** (Supabase free tier o VPS) | $0 – $5/mes |
| Fotos (objeto storage) | **Cloudflare R2** (10 GB gratis, **egreso $0**) | ~$0 |
| Hosting frontend | **Cloudflare Pages** (ilimitado gratis) | $0 |
| Auth | Supabase Auth o JWT propio | $0 |

**Costo mensual estimado: $0 a $5 USD** para decenas de operarios y miles de fotos (asumiendo compresión WebP).

### 1.2 Arquitectura de la PWA (Frontend / Offline)

```
┌─────────────────────────────────────────────┐
│              PWA (navegador móvil)          │
│  ┌───────────┐  ┌──────────────────────┐    │
│  │ React UI  │  │ Service Worker        │    │
│  │           │  │  - Cache app shell    │    │
│  │           │  │  - Cache tiles OSM    │    │
│  │           │  │  - Background Sync    │    │
│  └─────┬─────┘  └──────────┬───────────┘    │
│        │                   │                │
│  ┌─────▼───────────────────▼───────────┐    │
│  │ IndexedDB (Dexie.js)                │    │
│  │  - Tablas espejo del servidor       │    │
│  │  - outbox (cola de sincronización)  │    │
│  │  - fotos_pendientes (Blobs WebP)    │    │
│  └─────────────────────────────────────┘    │
└──────────────────┬──────────────────────────┘
                   │ HTTPS (cuando hay señal)
        ┌──────────▼──────────┐   ┌──────────────┐
        │ API (Hono/Supabase) │──▶│ PostgreSQL   │
        └──────────┬──────────┘   └──────────────┘
                   │ URLs prefirmadas
        ┌──────────▼──────────┐
        │ Cloudflare R2       │  (fotos WebP)
        └─────────────────────┘
```

**Service Worker (Workbox vía vite-plugin-pwa):**
- *Precache* del app shell (HTML, JS, CSS, iconos) → la app abre sin internet.
- *Runtime cache* `CacheFirst` para tiles de OSM (con expiración de 30 días y límite de entradas) → el operario ve el mapa de zonas ya visitadas aun sin señal.
- *Background Sync API* para reintentar la cola de sincronización cuando el SO detecta red.

**Dexie.js (IndexedDB):**

```ts
// db.ts
import Dexie, { Table } from 'dexie';

export class AppDB extends Dexie {
  contratos!: Table<Contrato>;
  proyectos!: Table<Proyecto>;
  propietarios!: Table<Propietario>;
  ubicaciones!: Table<UbicacionGPS>;
  avances!: Table<Avance>;
  fotos!: Table<FotoLocal>;      // incluye el Blob WebP
  outbox!: Table<OutboxItem>;    // cola de cambios pendientes

  constructor() {
    super('vivienda_db');
    this.version(1).stores({
      contratos:    'id, codigo, estado',
      proyectos:    'id, contrato_id, estado, updated_at',
      propietarios: 'id, proyecto_id, documento',
      ubicaciones:  'id, proyecto_id',
      avances:      'id, proyecto_id, fecha, updated_at',
      fotos:        'id, avance_id, sync_status',
      outbox:       '++seq, entidad, entidad_id, created_at'
    });
  }
}
export const db = new AppDB();
```

IndexedDB soporta cientos de MB (con `navigator.storage.persist()` se solicita almacenamiento persistente para que el SO no lo purgue). Los Blobs de fotos viven en IndexedDB hasta subirse y luego se eliminan localmente.

### 1.3 Mapas gratuitos: Leaflet + OpenStreetMap

- **Leaflet.js** (~42 KB) + tiles de `tile.openstreetmap.org` → **cero costo de API, sin API key**.
- Marcador arrastrable para **ajustar la ubicación** manualmente sobre el mapa.
- Cache de tiles vía Service Worker (o plugin `leaflet.offline` para pre-descargar la zona del municipio antes de salir a campo, con WiFi).
- Alternativa de tiles si el volumen crece: **MapTiler free tier** o servir tiles propios con `protomaps` (archivo .pmtiles estático en R2 — sigue siendo ~$0).

```ts
const map = L.map('map').setView([lat, lng], 17);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '© OpenStreetMap'
}).addTo(map);
const marker = L.marker([lat, lng], { draggable: true }).addTo(map);
marker.on('dragend', () => guardarAjuste(marker.getLatLng()));
```

### 1.4 Backend y base de datos

**Opción A (recomendada para arrancar): Supabase free tier**
- PostgreSQL administrado + API REST autogenerada (PostgREST) + Auth + Row Level Security.
- 500 MB de BD y 50k usuarios activos gratis; el salto al plan Pro es $25/mes solo si se crece mucho.
- Menos código propio que mantener: el "backend" se reduce a políticas RLS y 2-3 Edge Functions (firmar URLs de R2, endpoint de sync por lotes).

**Opción B: VPS básico ($4–6/mes, Hetzner/Contabo/Oracle Free Tier)**
- Node.js + **Hono** (framework de ~14 KB) + PostgreSQL + Caddy (HTTPS automático), todo en Docker Compose.
- Control total, sin límites de filas; recomendable cuando el proyecto se consolide.

En ambos casos el contrato de API es el mismo: **un endpoint de sincronización por lotes** (`POST /sync`) + **URLs prefirmadas** para subir fotos directo a R2 (el servidor nunca recibe los bytes de la foto → ancho de banda del backend ≈ 0).

### 1.5 Fotos: compresión en cliente + Cloudflare R2

**Compresión antes de guardar (ni siquiera se almacena el original):**

```ts
import imageCompression from 'browser-image-compression';

async function procesarFoto(file: File): Promise<Blob> {
  return imageCompression(file, {
    maxSizeMB: 0.25,          // ~250 KB objetivo
    maxWidthOrHeight: 1600,   // suficiente para evidencia de obra
    fileType: 'image/webp',
    initialQuality: 0.8,
    useWebWorker: true,
  });
}
```

Una foto de cámara de 4–6 MB queda en **150–300 KB WebP** (reducción ~95%). Con 10.000 fotos: ~2.5 GB → cabe en la capa gratuita de R2 (10 GB).

**Por qué R2 y no S3:** R2 cobra **$0 por egreso** (S3 cobra $0.09/GB). Ver las fotos en informes/galerías sale gratis. Subida vía **URL prefirmada** generada por el backend:

1. Cliente pide al API: "voy a subir foto `{uuid}.webp`".
2. API responde con URL prefirmada (válida 15 min).
3. Cliente hace `PUT` directo a R2.
4. Cliente confirma al API → se inserta la fila `fotos_evidencia`.

---

## 2. Modelo de Base de Datos Relacional (PostgreSQL)

Principios: **UUID generados en el cliente** (clave para el offline sin duplicados), `updated_at` + `deleted_at` (borrado lógico) en tablas sincronizables, y auditoría de dispositivo.

```sql
-- Extensión para UUIDs (si el servidor genera alguno)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ═══════════════ CONTRATOS (maestro) ═══════════════
CREATE TABLE contratos (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo          VARCHAR(50) NOT NULL UNIQUE,      -- ej. "CTR-2026-001"
    nombre          VARCHAR(200) NOT NULL,
    entidad_contratante VARCHAR(200),
    fecha_inicio    DATE NOT NULL,
    fecha_fin       DATE,
    valor_total     NUMERIC(15,2),
    estado          VARCHAR(20) NOT NULL DEFAULT 'activo'
                    CHECK (estado IN ('activo','suspendido','liquidado','terminado')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ═══════════════ PROYECTOS DE VIVIENDA ═══════════════
CREATE TABLE proyectos_vivienda (
    id              UUID PRIMARY KEY,                 -- generado en el CLIENTE
    contrato_id     UUID NOT NULL REFERENCES contratos(id) ON DELETE RESTRICT,
    codigo_interno  VARCHAR(50),
    direccion       VARCHAR(300),
    municipio       VARCHAR(100),
    vereda_barrio   VARCHAR(150),
    tipo_mejora     VARCHAR(100),                     -- ej. "cocina", "baño", "techo"
    estado          VARCHAR(20) NOT NULL DEFAULT 'registrado'
                    CHECK (estado IN ('registrado','en_ejecucion','entregado','anulado')),
    fecha_entrega   DATE,
    acta_entrega_url TEXT,                            -- PDF/foto del acta final en R2
    created_by      UUID,                             -- operario que lo creó
    device_id       VARCHAR(80),                      -- dispositivo de origen
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at      TIMESTAMPTZ                       -- borrado lógico
);
CREATE INDEX idx_proyectos_contrato ON proyectos_vivienda(contrato_id);
CREATE INDEX idx_proyectos_updated  ON proyectos_vivienda(updated_at);

-- ═══════════════ PROPIETARIOS ═══════════════
CREATE TABLE propietarios (
    id              UUID PRIMARY KEY,                 -- generado en el CLIENTE
    proyecto_id     UUID NOT NULL REFERENCES proyectos_vivienda(id) ON DELETE CASCADE,
    tipo_documento  VARCHAR(10) NOT NULL DEFAULT 'CC',
    documento       VARCHAR(20) NOT NULL,
    nombres         VARCHAR(150) NOT NULL,
    apellidos       VARCHAR(150) NOT NULL,
    telefono        VARCHAR(30),
    email           VARCHAR(150),
    es_beneficiario_principal BOOLEAN NOT NULL DEFAULT true,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (proyecto_id, documento)
);
CREATE INDEX idx_propietarios_proyecto ON propietarios(proyecto_id);
CREATE INDEX idx_propietarios_documento ON propietarios(documento);

-- ═══════════════ UBICACIONES GPS ═══════════════
-- Historial de capturas: se conserva la original del GPS y los ajustes manuales.
CREATE TABLE ubicaciones_gps (
    id              UUID PRIMARY KEY,                 -- generado en el CLIENTE
    proyecto_id     UUID NOT NULL REFERENCES proyectos_vivienda(id) ON DELETE CASCADE,
    latitud         NUMERIC(10,7) NOT NULL,           -- ~1 cm de precisión
    longitud        NUMERIC(10,7) NOT NULL,
    altitud_m       NUMERIC(8,2),
    precision_m     NUMERIC(8,2),                     -- accuracy que reporta el GPS
    origen          VARCHAR(15) NOT NULL DEFAULT 'gps'
                    CHECK (origen IN ('gps','ajuste_manual')),
    es_actual       BOOLEAN NOT NULL DEFAULT true,    -- la vigente para el proyecto
    capturado_at    TIMESTAMPTZ NOT NULL,             -- hora real de captura en campo
    device_id       VARCHAR(80),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ubicaciones_proyecto ON ubicaciones_gps(proyecto_id);
-- Solo una ubicación vigente por proyecto: la invariante la garantiza el
-- endpoint de sync (recalcula es_actual transaccionalmente tras cada lote).
-- No se usa índice ÚNICO parcial porque el INSERT de una captura nueva con
-- es_actual=true llegaría antes de desmarcar la anterior y lo violaría.
CREATE INDEX idx_ubicacion_actual ON ubicaciones_gps(proyecto_id) WHERE es_actual;

-- ═══════════════ AVANCES DE OBRA (bitácora) ═══════════════
CREATE TABLE avances_obra (
    id              UUID PRIMARY KEY,                 -- generado en el CLIENTE
    proyecto_id     UUID NOT NULL REFERENCES proyectos_vivienda(id) ON DELETE CASCADE,
    fecha           DATE NOT NULL,
    descripcion     TEXT NOT NULL,
    porcentaje_avance NUMERIC(5,2) CHECK (porcentaje_avance BETWEEN 0 AND 100),
    actividad       VARCHAR(150),                     -- ej. "instalación cubierta"
    registrado_por  UUID,
    device_id       VARCHAR(80),
    capturado_at    TIMESTAMPTZ NOT NULL,             -- momento real en campo
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at      TIMESTAMPTZ
);
CREATE INDEX idx_avances_proyecto ON avances_obra(proyecto_id, fecha);

-- ═══════════════ FOTOS DE EVIDENCIA ═══════════════
CREATE TABLE fotos_evidencia (
    id              UUID PRIMARY KEY,                 -- generado en el CLIENTE
    avance_id       UUID REFERENCES avances_obra(id) ON DELETE CASCADE,
    proyecto_id     UUID NOT NULL REFERENCES proyectos_vivienda(id) ON DELETE CASCADE,
    tipo            VARCHAR(20) NOT NULL DEFAULT 'avance'
                    CHECK (tipo IN ('antes','avance','despues','entrega','acta')),
    r2_key          TEXT NOT NULL UNIQUE,             -- ej. "fotos/{proyecto_id}/{id}.webp"
    mime_type       VARCHAR(30) NOT NULL DEFAULT 'image/webp',
    tamano_bytes    INTEGER,
    latitud         NUMERIC(10,7),                    -- geotag de la foto
    longitud        NUMERIC(10,7),
    capturado_at    TIMESTAMPTZ NOT NULL,
    device_id       VARCHAR(80),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_fotos_proyecto ON fotos_evidencia(proyecto_id);
CREATE INDEX idx_fotos_avance   ON fotos_evidencia(avance_id);

-- IMPORTANTE: updated_at lo asigna SIEMPRE el cliente (es la base del
-- last-write-wins). NO usar triggers que lo sobrescriban con now(): mezclarían
-- reloj de servidor y de cliente y los dispositivos con hora atrasada perderían
-- ediciones en silencio. Para auditar la hora de llegada, usar una columna
-- aparte (synced_at) con su propio trigger.
```

**Decisiones clave del modelo:**
- **UUID de cliente como PK** en todo lo creado en campo → dos operarios sin señal nunca colisionan y el reintento de sync es idempotente.
- `ubicaciones_gps` como **historial** (no un solo par lat/lng en el proyecto): se audita la captura GPS original vs. el ajuste manual en mapa; el índice parcial garantiza una sola vigente.
- `capturado_at` ≠ `created_at`: la hora real en campo importa aunque el registro llegue al servidor días después.
- Fotos: la BD guarda solo **metadatos + la clave R2**; los bytes viven en R2.

---

## 3. Estrategia de Sincronización y Geolocalización Offline

### 3.1 Captura GPS sin internet

**Punto crítico: el GPS no necesita internet.** El chip GPS del teléfono obtiene la posición por satélite; internet solo acelera el primer fix (A-GPS) y carga los tiles del mapa.

```ts
function capturarUbicacion(proyectoId: string) {
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      await db.ubicaciones.add({
        id: crypto.randomUUID(),          // UUID en el cliente
        proyecto_id: proyectoId,
        latitud: pos.coords.latitude,
        longitud: pos.coords.longitude,
        altitud_m: pos.coords.altitude,
        precision_m: pos.coords.accuracy, // mostrar al operario
        origen: 'gps',
        es_actual: true,
        capturado_at: new Date(pos.timestamp).toISOString(),
        device_id: getDeviceId(),
      });
      await encolarEnOutbox('ubicaciones_gps', /* ... */);
    },
    (err) => mostrarError(err),
    { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 }
  );
}
```

Reglas de UX en campo:
- Mostrar la **precisión en metros**; si `accuracy > 20 m`, sugerir reintentar a cielo abierto.
- Sin internet el mapa muestra tiles cacheados de la zona (pre-descargados con WiFi); si no hay tiles, se muestra igual la coordenada numérica y un fondo cuadriculado — la captura **nunca se bloquea** por falta de mapa.
- El ajuste manual (arrastrar el marcador) crea **una fila nueva** con `origen='ajuste_manual'` y desmarca la anterior (`es_actual=false`), preservando la evidencia GPS original.

### 3.2 Patrón de sincronización: Outbox + upsert idempotente

**Escritura local (siempre, haya o no señal):**
1. Toda mutación escribe en la tabla espejo de Dexie **y** agrega una entrada a `outbox` en la misma transacción de IndexedDB.
2. La UI lee siempre de Dexie → la app se siente instantánea y funciona 100% offline.

**Sincronización (al recuperar señal):**

```
Dispositivo                              Servidor
    │  detecta red (evento 'online' /       │
    │  Background Sync)                     │
    │                                       │
    │ POST /sync  { cambios: [outbox…],     │
    │              last_pulled_at }         │
    │──────────────────────────────────────▶│
    │                                       │ Por cada cambio:
    │                                       │  INSERT ... ON CONFLICT (id)
    │                                       │  DO UPDATE ... WHERE
    │                                       │  excluded.updated_at > tabla.updated_at
    │                                       │
    │ ◀─ { aplicados: [ids…],               │
    │      cambios_servidor: [filas con     │
    │      updated_at > last_pulled_at] }   │
    │                                       │
    │ borra ids de outbox,                  │
    │ hace upsert local de lo recibido,     │
    │ guarda nuevo last_pulled_at           │
```

**Por qué no hay duplicados:**
- El `id` (UUID) se genera **una sola vez en el cliente**. Si el POST se corta y se reintenta, el servidor hace `INSERT ... ON CONFLICT (id) DO UPDATE` → el reintento es **idempotente**: nunca crea una segunda fila.
- La entrada de `outbox` solo se borra cuando el servidor confirma el `id` como aplicado.

**Ejemplo del upsert en el servidor:**

```sql
INSERT INTO avances_obra (id, proyecto_id, fecha, descripcion,
                          porcentaje_avance, capturado_at, device_id, updated_at)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
ON CONFLICT (id) DO UPDATE SET
    descripcion       = EXCLUDED.descripcion,
    porcentaje_avance = EXCLUDED.porcentaje_avance,
    updated_at        = EXCLUDED.updated_at
WHERE EXCLUDED.updated_at > avances_obra.updated_at;  -- last-write-wins
```

**Conflictos:** política **last-write-wins por `updated_at`** es suficiente aquí, porque en la práctica cada proyecto lo edita un solo operario a la vez. Caso especial `ubicaciones_gps`: al ser un historial (solo INSERT, nunca UPDATE concurrente), los conflictos desaparecen por diseño — el servidor solo recalcula cuál fila queda con `es_actual=true` (la de `capturado_at` más reciente).

**Fotos (flujo separado, por tamaño):**
1. La foto comprimida (Blob WebP) queda en `db.fotos` con `sync_status='pendiente'`.
2. Al haber red: pedir URL prefirmada → `PUT` a R2 → confirmar → `sync_status='subida'` → borrar el Blob local (los metadatos quedan).
3. Se suben en cola de a una, priorizando datos estructurados primero (pesan KB) y fotos después; en conexiones 2G/3G rurales esto garantiza que la información crítica llegue primero.
4. La clave en R2 es determinística (`fotos/{proyecto_id}/{foto_id}.webp`) → reintentar un `PUT` sobrescribe el mismo objeto, jamás duplica.

**Disparadores de sync:** evento `online`, Background Sync del Service Worker, al abrir la app, y botón manual "Sincronizar ahora" con contador de pendientes visible (los operarios confían más cuando ven "0 pendientes").

---

## 4. Hoja de ruta sugerida

| Fase | Alcance | Duración est. |
|---|---|---|
| 1. MVP | PWA + Dexie + captura de proyectos/propietarios + GPS + sync básico contra Supabase | 3–4 semanas |
| 2. Fotos | Compresión WebP + R2 + bitácora de avances con evidencia | 2 semanas |
| 3. Mapas offline | Cache de tiles por municipio + ajuste de marcador | 1 semana |
| 4. Back-office | Panel web de supervisión: mapa de todos los proyectos, informes por contrato, export a Excel | 2–3 semanas |
