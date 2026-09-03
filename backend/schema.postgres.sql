-- DDL de referencia (PostgreSQL 16 / Neon / Supabase).
-- NOTA: no hace falta ejecutarlo a mano — el backend crea el esquema solo al
-- arrancar con DATABASE_URL definida (ver src/basedatos.js, versión idempotente
-- de este mismo DDL más la tabla usuarios).
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE contratos (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo          VARCHAR(50) NOT NULL UNIQUE,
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

CREATE TABLE proyectos_vivienda (
    id              UUID PRIMARY KEY,
    contrato_id     UUID NOT NULL REFERENCES contratos(id) ON DELETE RESTRICT,
    codigo_interno  VARCHAR(50),
    direccion       VARCHAR(300),
    municipio       VARCHAR(100),
    vereda_barrio   VARCHAR(150),
    tipo_mejora     VARCHAR(100),
    estado          VARCHAR(20) NOT NULL DEFAULT 'registrado'
                    CHECK (estado IN ('registrado','en_ejecucion','entregado','anulado')),
    fecha_entrega   DATE,
    created_by      UUID,
    device_id       VARCHAR(80),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at      TIMESTAMPTZ
);
CREATE INDEX idx_proyectos_contrato ON proyectos_vivienda(contrato_id);
CREATE INDEX idx_proyectos_updated  ON proyectos_vivienda(updated_at);

CREATE TABLE propietarios (
    id              UUID PRIMARY KEY,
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

CREATE TABLE ubicaciones_gps (
    id              UUID PRIMARY KEY,
    proyecto_id     UUID NOT NULL REFERENCES proyectos_vivienda(id) ON DELETE CASCADE,
    latitud         NUMERIC(10,7) NOT NULL,
    longitud        NUMERIC(10,7) NOT NULL,
    altitud_m       NUMERIC(8,2),
    precision_m     NUMERIC(8,2),
    origen          VARCHAR(15) NOT NULL DEFAULT 'gps'
                    CHECK (origen IN ('gps','ajuste_manual')),
    es_actual       BOOLEAN NOT NULL DEFAULT true,
    capturado_at    TIMESTAMPTZ NOT NULL,
    device_id       VARCHAR(80),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ubicaciones_proyecto ON ubicaciones_gps(proyecto_id);
-- NOTA: no se usa un índice único parcial sobre (proyecto_id) WHERE es_actual
-- porque el sync inserta la fila nueva con es_actual=true ANTES de desmarcar
-- la anterior (violaría el índice en el INSERT). La invariante "una sola
-- ubicación vigente por proyecto" la garantiza el endpoint de sync, que
-- recalcula es_actual transaccionalmente tras cada lote (recalcularUbicacionActual).
CREATE INDEX idx_ubicacion_actual ON ubicaciones_gps(proyecto_id) WHERE es_actual;

CREATE TABLE avances_obra (
    id              UUID PRIMARY KEY,
    proyecto_id     UUID NOT NULL REFERENCES proyectos_vivienda(id) ON DELETE CASCADE,
    fecha           DATE NOT NULL,
    descripcion     TEXT NOT NULL,
    porcentaje_avance NUMERIC(5,2) CHECK (porcentaje_avance BETWEEN 0 AND 100),
    actividad       VARCHAR(150),
    registrado_por  UUID,
    device_id       VARCHAR(80),
    capturado_at    TIMESTAMPTZ NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at      TIMESTAMPTZ
);
CREATE INDEX idx_avances_proyecto ON avances_obra(proyecto_id, fecha);

CREATE TABLE fotos_evidencia (
    id              UUID PRIMARY KEY,
    avance_id       UUID REFERENCES avances_obra(id) ON DELETE CASCADE,
    proyecto_id     UUID NOT NULL REFERENCES proyectos_vivienda(id) ON DELETE CASCADE,
    tipo            VARCHAR(20) NOT NULL DEFAULT 'avance'
                    CHECK (tipo IN ('antes','avance','despues','entrega','acta')),
    r2_key          TEXT NOT NULL UNIQUE,
    mime_type       VARCHAR(30) NOT NULL DEFAULT 'image/webp',
    tamano_bytes    INTEGER,
    latitud         NUMERIC(10,7),
    longitud        NUMERIC(10,7),
    capturado_at    TIMESTAMPTZ NOT NULL,
    device_id       VARCHAR(80),
    archivo_subido  BOOLEAN NOT NULL DEFAULT false,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_fotos_proyecto ON fotos_evidencia(proyecto_id);
CREATE INDEX idx_fotos_avance   ON fotos_evidencia(avance_id);

-- IMPORTANTE: NO agregar triggers que sobrescriban updated_at con now().
-- updated_at lo asigna SIEMPRE el cliente y es la base del last-write-wins
-- (INSERT ... ON CONFLICT ... WHERE excluded.updated_at > tabla.updated_at).
-- Un trigger BEFORE UPDATE que ponga now() mezclaría reloj de servidor y de
-- cliente y haría que dispositivos con hora atrasada perdieran sus ediciones
-- en silencio. Si se necesita auditar la hora de llegada al servidor, usar
-- una columna aparte:
--   ALTER TABLE <tabla> ADD COLUMN synced_at TIMESTAMPTZ NOT NULL DEFAULT now();
--   (y un trigger que actualice solo synced_at)
