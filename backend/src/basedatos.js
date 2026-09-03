// Capa de acceso a datos con dos motores intercambiables:
//
//   - SQLite (node:sqlite): desarrollo y pruebas, cero configuración.
//   - PostgreSQL (variable DATABASE_URL): producción gratuita PERSISTENTE
//     (Neon o Supabase) — el disco de Render free es efímero, la base externa no.
//     DATABASE_URL con prefijo "pglite" usa Postgres embebido (solo pruebas).
//
// El SQL se escribe una sola vez en dialecto común con '?' como marcador de
// parámetro; para Postgres se convierte a $1..$n. Las filas leídas se
// normalizan al formato que ya espera el resto del código y la PWA
// (booleanos como 0/1, fechas ISO-8601, números como number).
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from './auth.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = join(__dirname, '..', 'data');
export const FOTOS_DIR = join(DATA_DIR, 'fotos');

const URL_PG = process.env.DATABASE_URL ?? '';
export const esPostgres = URL_PG !== '';

// ─── Normalización de filas ───
// Postgres devuelve boolean/Date/NUMERIC-como-texto; SQLite ya entrega 0/1,
// TEXT e INTEGER. Se unifica aquí para que nadie más tenga que saber el motor.
const COLUMNAS_NUMERICAS = new Set([
  'valor_total', 'latitud', 'longitud', 'altitud_m', 'precision_m',
  'porcentaje_avance', 'tamano_bytes', 'n',
]);
const COLUMNAS_DIA = new Set(['fecha_inicio', 'fecha_fin', 'fecha', 'fecha_entrega']);

function normalizarFila(fila) {
  for (const clave of Object.keys(fila)) {
    const v = fila[clave];
    if (v == null) continue;
    if (typeof v === 'boolean') fila[clave] = v ? 1 : 0;
    else if (v instanceof Date) {
      fila[clave] = COLUMNAS_DIA.has(clave)
        // DATE llega como medianoche LOCAL del driver: formatear en local
        // para no correr el día al pasar por UTC.
        ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
        : v.toISOString();
    } else if (typeof v === 'bigint') fila[clave] = Number(v);
    else if (typeof v === 'string' && COLUMNAS_NUMERICAS.has(clave) && v !== '' && !Number.isNaN(Number(v))) {
      fila[clave] = Number(v);
    }
  }
  return fila;
}

const aPostgres = (sql) => {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
};

/** true si el error es una violación de UNIQUE, en cualquiera de los motores. */
export function esErrorUnique(err) {
  return err?.code === '23505' || String(err?.message ?? '').includes('UNIQUE');
}

// ─── Drivers ───
// Interfaz interna: { query(sql, params) -> {rows, changes}, exec(ddl), transaccion(fn) }
let driver;
let sqliteCrudo = null; // expuesto solo para las pruebas (acceso directo)
let cerrarMotor = async () => {};

function apiDe(queryFn) {
  return {
    q: async (sql, params = []) => (await queryFn(sql, params)).rows.map(normalizarFila),
    uno: async (sql, params = []) => {
      const { rows } = await queryFn(sql, params);
      return rows[0] ? normalizarFila(rows[0]) : undefined;
    },
    run: async (sql, params = []) => ({ changes: (await queryFn(sql, params)).changes }),
  };
}

if (!esPostgres) {
  const { DatabaseSync } = await import('node:sqlite');
  const rutaBD = process.env.VIVIENDA_DB ?? join(DATA_DIR, 'vivienda.db');
  if (rutaBD !== ':memory:') mkdirSync(FOTOS_DIR, { recursive: true });
  sqliteCrudo = new DatabaseSync(rutaBD);
  sqliteCrudo.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

  const consultar = async (sql, params = []) => {
    const stmt = sqliteCrudo.prepare(sql);
    if (/^\s*(select|pragma|with)/i.test(sql)) {
      return { rows: stmt.all(...params), changes: 0 };
    }
    const r = stmt.run(...params);
    return { rows: [], changes: Number(r.changes) };
  };
  driver = {
    query: consultar,
    exec: async (ddl) => sqliteCrudo.exec(ddl),
    async transaccion(fn) {
      sqliteCrudo.exec('BEGIN');
      try {
        const r = await fn(apiDe(consultar));
        sqliteCrudo.exec('COMMIT');
        return r;
      } catch (err) {
        sqliteCrudo.exec('ROLLBACK');
        throw err;
      }
    },
  };
  cerrarMotor = async () => sqliteCrudo.close();
} else if (URL_PG.startsWith('pglite')) {
  // Postgres embebido en memoria: valida el dialecto real de Postgres en las
  // pruebas sin necesitar un servidor.
  const { PGlite } = await import('@electric-sql/pglite');
  const pgl = new PGlite();
  const consultar = async (sql, params = []) => {
    const r = await pgl.query(aPostgres(sql), params);
    return { rows: r.rows ?? [], changes: r.affectedRows ?? 0 };
  };
  driver = {
    query: consultar,
    exec: async (ddl) => pgl.exec(ddl),
    async transaccion(fn) {
      await pgl.query('BEGIN');
      try {
        const r = await fn(apiDe(consultar));
        await pgl.query('COMMIT');
        return r;
      } catch (err) {
        await pgl.query('ROLLBACK').catch(() => {});
        throw err;
      }
    },
  };
  cerrarMotor = async () => pgl.close();
} else {
  const pg = (await import('pg')).default;
  // DATE y NUMERIC como texto/número estables (la normalización hace el resto).
  pg.types.setTypeParser(1082, (v) => v);          // DATE -> 'YYYY-MM-DD'
  pg.types.setTypeParser(20, (v) => Number(v));    // BIGINT (COUNT) -> number
  pg.types.setTypeParser(1700, (v) => Number(v));  // NUMERIC -> number
  const pool = new pg.Pool({
    connectionString: URL_PG,
    max: 5,
    // Neon/Supabase exigen TLS (sslmode=require). Conexión local sin TLS.
    ssl: /localhost|127\.0\.0\.1/.test(URL_PG) ? undefined : { rejectUnauthorized: false },
  });
  const consultarCon = (cliente) => async (sql, params = []) => {
    const r = await cliente.query(aPostgres(sql), params);
    return { rows: r.rows, changes: r.rowCount ?? 0 };
  };
  driver = {
    query: consultarCon(pool),
    exec: async (ddl) => { await pool.query(ddl); },
    async transaccion(fn) {
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const r = await fn(apiDe(consultarCon(cliente)));
        await cliente.query('COMMIT');
        return r;
      } catch (err) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        cliente.release();
      }
    },
  };
  cerrarMotor = async () => pool.end();
}

// ─── API pública ───
const api = apiDe(driver.query.bind(driver));
export const q = api.q;
export const uno = api.uno;
export const run = api.run;
export const transaccion = (fn) => driver.transaccion(fn);
export const cerrar = () => cerrarMotor();
export { sqliteCrudo };

// ─── Esquema ───
// SQLite conserva el DDL original (compatible con bases locales existentes).
const DDL_SQLITE = `
CREATE TABLE IF NOT EXISTS contratos (
  id            TEXT PRIMARY KEY,
  codigo        TEXT NOT NULL UNIQUE,
  nombre        TEXT NOT NULL,
  entidad_contratante TEXT,
  fecha_inicio  TEXT NOT NULL,
  fecha_fin     TEXT,
  valor_total   REAL,
  estado        TEXT NOT NULL DEFAULT 'activo'
                CHECK (estado IN ('activo','suspendido','liquidado','terminado')),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proyectos_vivienda (
  id            TEXT PRIMARY KEY,
  contrato_id   TEXT NOT NULL REFERENCES contratos(id),
  codigo_interno TEXT,
  direccion     TEXT,
  municipio     TEXT,
  vereda_barrio TEXT,
  tipo_mejora   TEXT,
  estado        TEXT NOT NULL DEFAULT 'registrado'
                CHECK (estado IN ('registrado','en_ejecucion','entregado','anulado')),
  fecha_entrega TEXT,
  created_by    TEXT,
  device_id     TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_proyectos_contrato ON proyectos_vivienda(contrato_id);
CREATE INDEX IF NOT EXISTS idx_proyectos_updated  ON proyectos_vivienda(updated_at);

CREATE TABLE IF NOT EXISTS propietarios (
  id            TEXT PRIMARY KEY,
  proyecto_id   TEXT NOT NULL REFERENCES proyectos_vivienda(id),
  tipo_documento TEXT NOT NULL DEFAULT 'CC',
  documento     TEXT NOT NULL,
  nombres       TEXT NOT NULL,
  apellidos     TEXT NOT NULL,
  telefono      TEXT,
  email         TEXT,
  es_beneficiario_principal INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_propietarios_proyecto ON propietarios(proyecto_id);

CREATE TABLE IF NOT EXISTS ubicaciones_gps (
  id            TEXT PRIMARY KEY,
  proyecto_id   TEXT NOT NULL REFERENCES proyectos_vivienda(id),
  latitud       REAL NOT NULL,
  longitud      REAL NOT NULL,
  altitud_m     REAL,
  precision_m   REAL,
  origen        TEXT NOT NULL DEFAULT 'gps' CHECK (origen IN ('gps','ajuste_manual')),
  es_actual     INTEGER NOT NULL DEFAULT 1,
  capturado_at  TEXT NOT NULL,
  device_id     TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ubicaciones_proyecto ON ubicaciones_gps(proyecto_id);

CREATE TABLE IF NOT EXISTS avances_obra (
  id            TEXT PRIMARY KEY,
  proyecto_id   TEXT NOT NULL REFERENCES proyectos_vivienda(id),
  fecha         TEXT NOT NULL,
  descripcion   TEXT NOT NULL,
  porcentaje_avance REAL CHECK (porcentaje_avance BETWEEN 0 AND 100),
  actividad     TEXT,
  registrado_por TEXT,
  device_id     TEXT,
  capturado_at  TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_avances_proyecto ON avances_obra(proyecto_id, fecha);

CREATE TABLE IF NOT EXISTS fotos_evidencia (
  id            TEXT PRIMARY KEY,
  avance_id     TEXT REFERENCES avances_obra(id),
  proyecto_id   TEXT NOT NULL REFERENCES proyectos_vivienda(id),
  tipo          TEXT NOT NULL DEFAULT 'avance'
                CHECK (tipo IN ('antes','avance','despues','entrega','acta')),
  r2_key        TEXT NOT NULL UNIQUE,
  mime_type     TEXT NOT NULL DEFAULT 'image/webp',
  tamano_bytes  INTEGER,
  latitud       REAL,
  longitud      REAL,
  capturado_at  TEXT NOT NULL,
  device_id     TEXT,
  archivo_subido INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fotos_proyecto ON fotos_evidencia(proyecto_id);

CREATE TABLE IF NOT EXISTS usuarios (
  id            TEXT PRIMARY KEY,
  usuario       TEXT NOT NULL UNIQUE,
  nombre        TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  rol           TEXT NOT NULL DEFAULT 'operario' CHECK (rol IN ('operario','admin')),
  activo        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL
);
`;

// Postgres: espejo de schema.postgres.sql en versión idempotente, más la tabla
// de usuarios (activo INTEGER para que `activo = 1` funcione igual que en SQLite).
const DDL_POSTGRES = `
CREATE TABLE IF NOT EXISTS contratos (
  id              UUID PRIMARY KEY,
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

CREATE TABLE IF NOT EXISTS proyectos_vivienda (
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
  created_by      VARCHAR(80),
  device_id       VARCHAR(80),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_proyectos_contrato ON proyectos_vivienda(contrato_id);
CREATE INDEX IF NOT EXISTS idx_proyectos_updated  ON proyectos_vivienda(updated_at);

CREATE TABLE IF NOT EXISTS propietarios (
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
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_propietarios_proyecto ON propietarios(proyecto_id);

CREATE TABLE IF NOT EXISTS ubicaciones_gps (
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
CREATE INDEX IF NOT EXISTS idx_ubicaciones_proyecto ON ubicaciones_gps(proyecto_id);

CREATE TABLE IF NOT EXISTS avances_obra (
  id              UUID PRIMARY KEY,
  proyecto_id     UUID NOT NULL REFERENCES proyectos_vivienda(id) ON DELETE CASCADE,
  fecha           DATE NOT NULL,
  descripcion     TEXT NOT NULL,
  porcentaje_avance NUMERIC(5,2) CHECK (porcentaje_avance BETWEEN 0 AND 100),
  actividad       VARCHAR(150),
  registrado_por  VARCHAR(80),
  device_id       VARCHAR(80),
  capturado_at    TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_avances_proyecto ON avances_obra(proyecto_id, fecha);

CREATE TABLE IF NOT EXISTS fotos_evidencia (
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
CREATE INDEX IF NOT EXISTS idx_fotos_proyecto ON fotos_evidencia(proyecto_id);
CREATE INDEX IF NOT EXISTS idx_fotos_avance   ON fotos_evidencia(avance_id);

CREATE TABLE IF NOT EXISTS usuarios (
  id            UUID PRIMARY KEY,
  usuario       VARCHAR(30) NOT NULL UNIQUE,
  nombre        VARCHAR(150) NOT NULL,
  password_hash TEXT NOT NULL,
  rol           VARCHAR(10) NOT NULL DEFAULT 'operario' CHECK (rol IN ('operario','admin')),
  activo        INTEGER NOT NULL DEFAULT 1,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

await driver.exec(esPostgres ? DDL_POSTGRES : DDL_SQLITE);

// ─── Seeds del primer arranque (idénticos en ambos motores) ───
const hayUsuarios = await uno('SELECT COUNT(*) n FROM usuarios');
if (hayUsuarios.n === 0) {
  const claveInicial = process.env.ADMIN_PASSWORD ?? 'admin123';
  await run(
    `INSERT INTO usuarios (id, usuario, nombre, password_hash, rol, activo, created_at)
     VALUES (?, 'admin', 'Administrador', ?, 'admin', 1, ?)`,
    [crypto.randomUUID(), hashPassword(claveInicial), new Date().toISOString()]
  );
  if (!process.env.ADMIN_PASSWORD) {
    console.warn('⚠ Usuario inicial: admin / admin123 — CAMBIAR LA CONTRASEÑA (node scripts/usuario.mjs password admin)');
  }
}

const hayContratos = await uno('SELECT COUNT(*) n FROM contratos');
if (hayContratos.n === 0) {
  const ahora = new Date().toISOString();
  await run(
    `INSERT INTO contratos (id, codigo, nombre, entidad_contratante, fecha_inicio, valor_total, estado, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'activo', ?, ?)`,
    [
      crypto.randomUUID(),
      'CTR-2026-001',
      'Mejoramiento de Vivienda Rural — Fase I',
      'Alcaldía Municipal',
      '2026-01-15',
      850000000,
      ahora,
      ahora,
    ]
  );
}
