// Puente de compatibilidad: el acceso a datos vive en basedatos.js (SQLite o
// PostgreSQL según DATABASE_URL). `db` es el handle crudo de SQLite y existe
// SOLO cuando ese motor está activo — lo usan las pruebas para inspección
// directa; el código de la aplicación debe usar q/uno/run/transaccion.
export {
  sqliteCrudo as db,
  q, uno, run, transaccion, cerrar,
  esPostgres, esErrorUnique,
  DATA_DIR, FOTOS_DIR,
} from './basedatos.js';
