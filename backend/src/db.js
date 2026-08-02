// Base de datos de desarrollo: SQLite nativo de Node (node:sqlite).
// En producción se usa PostgreSQL con el DDL de ../schema.postgres.sql.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from './auth.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = join(__dirname, '..', 'data');
export const FOTOS_DIR = join(DATA_DIR, 'fotos');
mkdirSync(FOTOS_DIR, { recursive: true });

// VIVIENDA_DB permite usar ':memory:' en las pruebas sin tocar los datos reales.
export const db = new DatabaseSync(process.env.VIVIENDA_DB ?? join(DATA_DIR, 'vivienda.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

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
`);

// Seed de usuarios en el primer arranque. En hosting (Render) la contraseña
// viene de la variable ADMIN_PASSWORD; en desarrollo local es admin123 y debe
// cambiarse antes de exponer: node scripts/usuario.mjs password admin
const hayUsuarios = db.prepare('SELECT COUNT(*) AS n FROM usuarios').get();
if (hayUsuarios.n === 0) {
  const claveInicial = process.env.ADMIN_PASSWORD ?? 'admin123';
  db.prepare(`
    INSERT INTO usuarios (id, usuario, nombre, password_hash, rol, activo, created_at)
    VALUES (?, 'admin', 'Administrador', ?, 'admin', 1, ?)
  `).run(crypto.randomUUID(), hashPassword(claveInicial), new Date().toISOString());
  if (!process.env.ADMIN_PASSWORD) {
    console.warn('⚠ Usuario inicial: admin / admin123 — CAMBIAR LA CONTRASEÑA (node scripts/usuario.mjs password admin)');
  }
}

// Seed: un contrato de ejemplo para que la app no arranque vacía.
const hayContratos = db.prepare('SELECT COUNT(*) AS n FROM contratos').get();
if (hayContratos.n === 0) {
  const ahora = new Date().toISOString();
  db.prepare(`
    INSERT INTO contratos (id, codigo, nombre, entidad_contratante, fecha_inicio, valor_total, estado, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'activo', ?, ?)
  `).run(
    crypto.randomUUID(),
    'CTR-2026-001',
    'Mejoramiento de Vivienda Rural — Fase I',
    'Alcaldía Municipal',
    '2026-01-15',
    850000000,
    ahora,
    ahora
  );
}
