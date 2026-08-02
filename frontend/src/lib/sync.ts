// Motor de sincronización: patrón Outbox + upsert idempotente en el servidor.
// Datos estructurados primero (pesan KB), fotos después (pesan cientos de KB).
import { db, type TablaSync, type OutboxItem } from '../db';
import { apiUrl } from './api';
import { encabezadosAuth, getSesion } from './auth';

const TABLA_LOCAL: Record<TablaSync, () => any> = {
  contratos: () => db.contratos,
  proyectos_vivienda: () => db.proyectos,
  propietarios: () => db.propietarios,
  ubicaciones_gps: () => db.ubicaciones,
  avances_obra: () => db.avances,
  fotos_evidencia: () => db.fotos,
};

const DRIFT_MAX_MS = 5 * 60 * 1000; // desfase de reloj tolerado antes de avisar

export type EstadoSync =
  | 'inactivo' | 'sincronizando' | 'error' | 'sin_red' | 'sesion_vencida';
type Oyente = (estado: EstadoSync, mensaje?: string) => void;
const oyentes = new Set<Oyente>();
let estadoActual: EstadoSync = 'inactivo';

export function onSyncEstado(fn: Oyente) {
  oyentes.add(fn);
  fn(estadoActual);
  return () => {
    oyentes.delete(fn);
  };
}

function emitir(estado: EstadoSync, mensaje?: string) {
  estadoActual = estado;
  oyentes.forEach((fn) => fn(estado, mensaje));
}

let sincronizando = false;

/** Sincroniza datos estructurados y luego la cola de fotos. Seguro de reintentar. */
export async function sincronizar(): Promise<void> {
  if (sincronizando) return;
  if (!getSesion()) return; // sin sesión no hay contra quién sincronizar
  if (!navigator.onLine) {
    emitir('sin_red');
    return;
  }
  sincronizando = true;
  emitir('sincronizando');
  try {
    await syncDatos();
    await syncFotos();
    emitir('inactivo');
  } catch (err: any) {
    // Token vencido/inválido: los datos locales quedan intactos y en cola;
    // solo hay que volver a iniciar sesión cuando haya señal.
    if (err?.message === 'sesion_vencida') emitir('sesion_vencida');
    else emitir('error', err?.message ?? 'error de red');
  } finally {
    sincronizando = false;
  }
}

async function syncDatos() {
  const pendientes = await db.outbox.orderBy('seq').toArray();
  const lastPulled = (await db.meta.get('last_pulled_at'))?.valor ?? null;

  // Armar el lote leyendo el estado ACTUAL de cada fila pendiente, y recordar
  // exactamente qué versión (updated_at) viajó en este lote: si el usuario
  // edita la fila mientras el fetch está en vuelo, la entrada del outbox se
  // conserva y la nueva versión viaja en el siguiente ciclo.
  const cambios: Partial<Record<TablaSync, any[]>> = {};
  const versionEnviada = new Map<string, string>(); // "tabla:id" -> updated_at
  const huerfanos: number[] = [];
  for (const item of pendientes) {
    const fila = await TABLA_LOCAL[item.tabla]().get(item.entidad_id);
    if (fila) {
      (cambios[item.tabla] ??= []).push(fila);
      versionEnviada.set(`${item.tabla}:${item.entidad_id}`, fila.updated_at);
    } else {
      // Sin fila local no hay nada que enviar: sacarlo de la cola.
      huerfanos.push(item.seq!);
    }
  }
  if (huerfanos.length) await db.outbox.bulkDelete(huerfanos);

  const res = await fetch(apiUrl('/api/sync'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...encabezadosAuth() },
    body: JSON.stringify({ cambios, last_pulled_at: lastPulled }),
  });
  if (res.status === 401) throw new Error('sesion_vencida');
  if (!res.ok) throw new Error(`sync HTTP ${res.status}`);
  const data = await res.json();

  // Aviso de reloj desfasado: el LWW depende del reloj del dispositivo.
  const driftMs = Math.abs(Date.now() - new Date(data.server_time).getTime());
  await db.meta.put({ clave: 'drift_ms', valor: String(driftMs > DRIFT_MAX_MS ? driftMs : 0) });

  // 1) Borrar del outbox lo confirmado, solo si la fila no cambió en vuelo.
  const confirmados = new Set<string>();
  for (const [tabla, ids] of Object.entries(data.aplicados ?? {})) {
    for (const id of ids as string[]) confirmados.add(`${tabla}:${id}`);
  }
  // Los rechazados (FK rota, UNIQUE, CHECK…) también salen de la cola —
  // reintentarlos eternamente bloquearía el resto — pero quedan REGISTRADOS
  // para que la UI los muestre; nunca se descartan en silencio.
  const rechazadosNuevos: { tabla: string; id: string; error: string }[] = data.rechazados ?? [];
  for (const r of rechazadosNuevos) confirmados.add(`${r.tabla}:${r.id}`);

  const aBorrar: number[] = [];
  for (const p of pendientes as OutboxItem[]) {
    const clave = `${p.tabla}:${p.entidad_id}`;
    if (!confirmados.has(clave)) continue;
    const enviada = versionEnviada.get(clave);
    const actual = await TABLA_LOCAL[p.tabla]().get(p.entidad_id);
    // Si la fila cambió mientras el lote estaba en vuelo, se queda en cola.
    if (actual && enviada && actual.updated_at !== enviada) continue;
    if (p.seq != null) aBorrar.push(p.seq);
  }
  await db.outbox.bulkDelete(aBorrar);

  if (rechazadosNuevos.length) {
    await db.errores_sync.bulkAdd(
      rechazadosNuevos.map((r) => ({
        tabla: r.tabla,
        entidad_id: r.id,
        error: r.error,
        created_at: new Date().toISOString(),
      }))
    );
    console.warn('Cambios rechazados por el servidor:', rechazadosNuevos);
  }

  // 2) Aplicar cambios del servidor, sin pisar ediciones locales aún pendientes.
  const aunPendientes = new Set(
    (await db.outbox.toArray()).map((p) => `${p.tabla}:${p.entidad_id}`)
  );
  for (const [tabla, filas] of Object.entries(data.servidor ?? {})) {
    const local = TABLA_LOCAL[tabla as TablaSync]?.();
    if (!local) continue;
    for (const fila of filas as any[]) {
      if (aunPendientes.has(`${tabla}:${fila.id}`)) continue;
      const existente = await local.get(fila.id);
      if (!existente || fila.updated_at >= existente.updated_at) {
        await local.put(fila);
      }
    }
  }

  await db.meta.put({ clave: 'last_pulled_at', valor: data.server_time });
}

async function syncFotos() {
  const pendientes = await db.fotos_blobs
    .where('sync_status')
    .equals('pendiente')
    .toArray();
  // Si los METADATOS de la foto fueron rechazados por el servidor (FK rota,
  // etc.), subir el binario dejaría un archivo huérfano: se descarta el blob.
  const rechazadas = new Set(
    (await db.errores_sync.where('tabla').equals('fotos_evidencia').toArray())
      .map((e) => e.entidad_id)
  );
  for (const f of pendientes) {
    if (rechazadas.has(f.foto_id)) {
      await db.fotos_blobs.delete(f.foto_id);
      continue;
    }
    // Clave determinística: reintentar sobrescribe, nunca duplica.
    const res = await fetch(apiUrl(`/api/fotos/${f.proyecto_id}/${f.foto_id}`), {
      method: 'PUT',
      headers: { 'Content-Type': 'image/webp', ...encabezadosAuth() },
      body: f.blob,
    });
    if (res.status === 401) throw new Error('sesion_vencida');
    if (!res.ok) throw new Error(`subida de foto HTTP ${res.status}`);
    // Ya está en el servidor: liberar el almacenamiento local del dispositivo.
    // urlDeFoto() hace fallback automático a /api/fotos/… cuando no hay blob.
    await db.fotos_blobs.delete(f.foto_id);
  }
}

/** Disparadores automáticos: recuperar señal, abrir la app, cada 2 minutos. */
export function iniciarAutoSync() {
  window.addEventListener('online', () => void sincronizar());
  window.addEventListener('offline', () => emitir('sin_red'));
  setInterval(() => {
    if (navigator.onLine) void sincronizar();
  }, 2 * 60 * 1000);
  void sincronizar();
}
