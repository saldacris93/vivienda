// Indicador de sincronización: pendientes en cola, rechazos del servidor y
// estado de red. Los operarios confían más cuando ven "0 pendientes".
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { onSyncEstado, sincronizar, type EstadoSync } from '../lib/sync';

export default function SyncBadge() {
  const [estado, setEstado] = useState<EstadoSync>('inactivo');
  const pendientes = useLiveQuery(async () => {
    const datos = await db.outbox.count();
    const fotos = await db.fotos_blobs.where('sync_status').equals('pendiente').count();
    return datos + fotos;
  }, [], 0);
  const rechazados = useLiveQuery(() => db.errores_sync.count(), [], 0);
  const driftMs = useLiveQuery(
    async () => Number((await db.meta.get('drift_ms'))?.valor ?? 0),
    [],
    0
  );

  useEffect(() => onSyncEstado((e) => setEstado(e)), []);

  const texto =
    estado === 'sincronizando' ? 'Sincronizando…'
    : estado === 'sesion_vencida' ? '🔒 Sesión vencida'
    : estado === 'sin_red' ? `⚠ Sin señal · ${pendientes} pend.`
    : estado === 'error' ? `⚠ Error · ${pendientes} pend.`
    : rechazados > 0 ? `⚠ ${rechazados} rechazados`
    : pendientes > 0 ? `${pendientes} pendientes`
    : driftMs > 0 ? '⚠ Reloj desfasado'
    : '✓ Al día';

  const clase = [
    'chip-sync',
    estado === 'sincronizando' ? 'girando'
      : estado === 'sin_red' || estado === 'error' || estado === 'sesion_vencida' || rechazados > 0
        ? 'sin-red'
      : pendientes > 0 || driftMs > 0 ? 'pendientes'
      : '',
  ].join(' ').trim();

  const detalle =
    rechazados > 0
      ? `${rechazados} registros rechazados por el servidor: revísalos con el supervisor. Toca para sincronizar.`
      : driftMs > 0
        ? `La hora del dispositivo difiere ${Math.round(driftMs / 60000)} min del servidor: ajústala para evitar conflictos. Toca para sincronizar.`
        : 'Toca para sincronizar ahora';

  return (
    <button className={clase} onClick={() => void sincronizar()} title={detalle}>
      {texto}
    </button>
  );
}
