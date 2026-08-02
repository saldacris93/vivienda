// Lógica de sincronización: upserts idempotentes por UUID con last-write-wins.
// El cliente genera los UUID, por lo que reintentar un lote jamás duplica filas.
import { db } from './db.js';

// Columnas sincronizables por tabla (id siempre primero).
const TABLAS = {
  contratos: [
    'id', 'codigo', 'nombre', 'entidad_contratante', 'fecha_inicio', 'fecha_fin',
    'valor_total', 'estado', 'created_at', 'updated_at',
  ],
  proyectos_vivienda: [
    'id', 'contrato_id', 'codigo_interno', 'direccion', 'municipio', 'vereda_barrio',
    'tipo_mejora', 'estado', 'fecha_entrega', 'created_by', 'device_id',
    'created_at', 'updated_at', 'deleted_at',
  ],
  propietarios: [
    'id', 'proyecto_id', 'tipo_documento', 'documento', 'nombres', 'apellidos',
    'telefono', 'email', 'es_beneficiario_principal', 'created_at', 'updated_at',
  ],
  ubicaciones_gps: [
    'id', 'proyecto_id', 'latitud', 'longitud', 'altitud_m', 'precision_m',
    'origen', 'es_actual', 'capturado_at', 'device_id', 'created_at', 'updated_at',
  ],
  avances_obra: [
    'id', 'proyecto_id', 'fecha', 'descripcion', 'porcentaje_avance', 'actividad',
    'registrado_por', 'device_id', 'capturado_at', 'created_at', 'updated_at', 'deleted_at',
  ],
  fotos_evidencia: [
    'id', 'avance_id', 'proyecto_id', 'tipo', 'r2_key', 'mime_type', 'tamano_bytes',
    'latitud', 'longitud', 'capturado_at', 'device_id', 'created_at', 'updated_at',
  ],
};

// Las FK obligan a aplicar padres antes que hijos.
const ORDEN = [
  'contratos', 'proyectos_vivienda', 'propietarios',
  'ubicaciones_gps', 'avances_obra', 'fotos_evidencia',
];

const upsertStmts = {};
for (const [tabla, cols] of Object.entries(TABLAS)) {
  const sets = cols
    .filter((c) => c !== 'id' && c !== 'created_at')
    .map((c) => `${c} = excluded.${c}`)
    .join(', ');
  upsertStmts[tabla] = db.prepare(`
    INSERT INTO ${tabla} (${cols.join(', ')})
    VALUES (${cols.map(() => '?').join(', ')})
    ON CONFLICT(id) DO UPDATE SET ${sets}
    WHERE excluded.updated_at > ${tabla}.updated_at
  `);
}

const normalizar = (tabla, fila) =>
  TABLAS[tabla].map((c) => {
    const v = fila[c];
    if (v === undefined) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
  });

function recalcularUbicacionActual(proyectoIds) {
  // Una sola ubicación vigente por proyecto: la de captura más reciente.
  const stmt = db.prepare(`
    UPDATE ubicaciones_gps SET es_actual = CASE WHEN id = (
      SELECT id FROM ubicaciones_gps u2
      WHERE u2.proyecto_id = ubicaciones_gps.proyecto_id
      ORDER BY u2.capturado_at DESC, u2.id DESC LIMIT 1
    ) THEN 1 ELSE 0 END
    WHERE proyecto_id = ?
  `);
  for (const pid of proyectoIds) stmt.run(pid);
}

/**
 * Aplica un lote de cambios del cliente y devuelve los cambios del servidor
 * posteriores a last_pulled_at. Todo dentro de una transacción.
 */
export function procesarSync({ cambios = {}, last_pulled_at = null }) {
  const serverTime = new Date().toISOString();
  const aplicados = {};
  const rechazados = [];

  db.exec('BEGIN');
  try {
    const proyectosConUbicacionNueva = new Set();
    for (const tabla of ORDEN) {
      const filas = cambios[tabla] ?? [];
      if (!filas.length) continue;
      aplicados[tabla] = [];
      for (const fila of filas) {
        if (!fila?.id) continue;
        try {
          upsertStmts[tabla].run(...normalizar(tabla, fila));
          aplicados[tabla].push(fila.id);
          if (tabla === 'ubicaciones_gps') proyectosConUbicacionNueva.add(fila.proyecto_id);
        } catch (err) {
          // FK rota, CHECK violado, código duplicado… se reporta sin tumbar el lote.
          rechazados.push({ tabla, id: fila.id, error: err.message });
        }
      }
    }
    recalcularUbicacionActual(proyectosConUbicacionNueva);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  // Pull: todo lo modificado en el servidor desde la última sincronización.
  // Se excluye lo posterior a serverTime para no perder escrituras concurrentes.
  const servidor = {};
  for (const tabla of ORDEN) {
    const filas = last_pulled_at
      ? db.prepare(
          `SELECT * FROM ${tabla} WHERE updated_at > ? AND updated_at <= ?`
        ).all(last_pulled_at, serverTime)
      : db.prepare(`SELECT * FROM ${tabla} WHERE updated_at <= ?`).all(serverTime);
    if (filas.length) servidor[tabla] = filas;
  }

  return { aplicados, rechazados, servidor, server_time: serverTime };
}
