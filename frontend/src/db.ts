// Almacenamiento local offline-first: IndexedDB vía Dexie.
// Las tablas espejo replican el esquema del servidor; `outbox` es la cola de
// cambios pendientes y `fotos_blobs` guarda los WebP hasta que se suben.
import Dexie, { type Table } from 'dexie';

export type EstadoContrato = 'activo' | 'suspendido' | 'liquidado' | 'terminado';
export type EstadoProyecto = 'registrado' | 'en_ejecucion' | 'entregado' | 'anulado';
export type TipoFoto = 'antes' | 'avance' | 'despues' | 'entrega' | 'acta';

export interface Contrato {
  id: string;
  codigo: string;
  nombre: string;
  entidad_contratante?: string | null;
  fecha_inicio: string;
  fecha_fin?: string | null;
  valor_total?: number | null;
  estado: EstadoContrato;
  created_at: string;
  updated_at: string;
}

export interface Proyecto {
  id: string;
  contrato_id: string;
  codigo_interno?: string | null;
  direccion?: string | null;
  municipio?: string | null;
  vereda_barrio?: string | null;
  tipo_mejora?: string | null;
  estado: EstadoProyecto;
  fecha_entrega?: string | null;
  created_by?: string | null;
  device_id?: string | null;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
}

export interface Propietario {
  id: string;
  proyecto_id: string;
  tipo_documento: string;
  documento: string;
  nombres: string;
  apellidos: string;
  telefono?: string | null;
  email?: string | null;
  es_beneficiario_principal: number; // 1 | 0 (compat SQLite)
  created_at: string;
  updated_at: string;
}

export interface UbicacionGPS {
  id: string;
  proyecto_id: string;
  latitud: number;
  longitud: number;
  altitud_m?: number | null;
  precision_m?: number | null;
  origen: 'gps' | 'ajuste_manual';
  es_actual: number; // 1 | 0
  capturado_at: string;
  device_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Avance {
  id: string;
  proyecto_id: string;
  fecha: string;
  descripcion: string;
  porcentaje_avance?: number | null;
  actividad?: string | null;
  registrado_por?: string | null;
  device_id?: string | null;
  capturado_at: string;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
}

export interface FotoEvidencia {
  id: string;
  avance_id?: string | null;
  proyecto_id: string;
  tipo: TipoFoto;
  r2_key: string;
  mime_type: string;
  tamano_bytes?: number | null;
  latitud?: number | null;
  longitud?: number | null;
  capturado_at: string;
  device_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FotoBlob {
  foto_id: string;
  proyecto_id: string;
  blob: Blob;
  sync_status: 'pendiente' | 'subida';
}

export type TablaSync =
  | 'contratos'
  | 'proyectos_vivienda'
  | 'propietarios'
  | 'ubicaciones_gps'
  | 'avances_obra'
  | 'fotos_evidencia';

export interface OutboxItem {
  seq?: number;
  tabla: TablaSync;
  entidad_id: string;
  created_at: string;
}

export interface MetaItem {
  clave: string;
  valor: string;
}

/** Zona de mapa descargada para trabajar sin señal. Los tiles viven en el
 *  caché 'osm-tiles' (el mismo que usa el Service Worker); aquí solo queda el
 *  registro para listar, estimar espacio y poder borrarlos. */
export interface ZonaMapa {
  id?: number;
  nombre: string;
  norte: number;
  sur: number;
  este: number;
  oeste: number;
  z_min: number;
  z_max: number;
  tiles: number;
  bytes: number;
  creado_at: string;
}

/** Cambio rechazado por el servidor (FK rota, UNIQUE, CHECK…): sale de la
 *  cola de reintento pero queda visible para el operario, nunca en silencio. */
export interface ErrorSync {
  seq?: number;
  tabla: string;
  entidad_id: string;
  error: string;
  created_at: string;
}

export class AppDB extends Dexie {
  contratos!: Table<Contrato, string>;
  proyectos!: Table<Proyecto, string>;
  propietarios!: Table<Propietario, string>;
  ubicaciones!: Table<UbicacionGPS, string>;
  avances!: Table<Avance, string>;
  fotos!: Table<FotoEvidencia, string>;
  fotos_blobs!: Table<FotoBlob, string>;
  outbox!: Table<OutboxItem, number>;
  meta!: Table<MetaItem, string>;
  errores_sync!: Table<ErrorSync, number>;
  zonas_mapa!: Table<ZonaMapa, number>;

  constructor() {
    super('vivienda_db');
    this.version(1).stores({
      contratos: 'id, codigo, estado, updated_at',
      proyectos: 'id, contrato_id, estado, updated_at',
      propietarios: 'id, proyecto_id, documento',
      ubicaciones: 'id, proyecto_id, es_actual',
      avances: 'id, proyecto_id, fecha, updated_at',
      fotos: 'id, proyecto_id, avance_id',
      fotos_blobs: 'foto_id, proyecto_id, sync_status',
      outbox: '++seq, [tabla+entidad_id], created_at',
      meta: 'clave',
    });
    this.version(2).stores({
      errores_sync: '++seq, tabla, entidad_id, created_at',
    });
    this.version(3).stores({
      zonas_mapa: '++id, creado_at',
    });
  }
}

export const db = new AppDB();

// Solicitar almacenamiento persistente para que el SO no purgue IndexedDB.
if (navigator.storage?.persist) {
  navigator.storage.persist().catch(() => {});
}

export const ahora = () => new Date().toISOString();
export const nuevoId = () => crypto.randomUUID();

/** Escribe la fila local y la encola en el outbox en una sola transacción. */
export async function guardarYEncolar<T extends { id: string }>(
  tablaLocal: Table<T, string>,
  tablaServidor: TablaSync,
  fila: T
): Promise<void> {
  await db.transaction('rw', [tablaLocal, db.outbox], async () => {
    await tablaLocal.put(fila);
    const ya = await db.outbox
      .where('[tabla+entidad_id]')
      .equals([tablaServidor, fila.id])
      .first();
    if (!ya) {
      await db.outbox.add({
        tabla: tablaServidor,
        entidad_id: fila.id,
        created_at: ahora(),
      });
    }
  });
}
