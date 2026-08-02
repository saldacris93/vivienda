// Captura GPS: funciona sin internet (el chip GPS es satelital).
import { db, ahora, nuevoId, guardarYEncolar, type UbicacionGPS } from '../db';
import { getDeviceId } from './device';

export function capturarPosicion(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Este dispositivo no soporta geolocalización'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 30000,
      maximumAge: 0,
    });
  });
}

async function marcarComoActual(proyectoId: string, nuevaId: string) {
  const anteriores = await db.ubicaciones
    .where('proyecto_id')
    .equals(proyectoId)
    .toArray();
  for (const u of anteriores) {
    if (u.id !== nuevaId && u.es_actual) {
      await guardarYEncolar(db.ubicaciones, 'ubicaciones_gps', {
        ...u,
        es_actual: 0,
        updated_at: ahora(),
      });
    }
  }
}

/** Guarda una captura del GPS del dispositivo como ubicación vigente. */
export async function guardarCapturaGPS(
  proyectoId: string,
  pos: GeolocationPosition
): Promise<UbicacionGPS> {
  const ts = ahora();
  const u: UbicacionGPS = {
    id: nuevoId(),
    proyecto_id: proyectoId,
    latitud: pos.coords.latitude,
    longitud: pos.coords.longitude,
    altitud_m: pos.coords.altitude,
    precision_m: pos.coords.accuracy,
    origen: 'gps',
    es_actual: 1,
    capturado_at: new Date(pos.timestamp).toISOString(),
    device_id: getDeviceId(),
    created_at: ts,
    updated_at: ts,
  };
  await guardarYEncolar(db.ubicaciones, 'ubicaciones_gps', u);
  await marcarComoActual(proyectoId, u.id);
  return u;
}

/** Guarda un ajuste manual (marcador arrastrado) preservando el historial GPS. */
export async function guardarAjusteManual(
  proyectoId: string,
  latitud: number,
  longitud: number
): Promise<UbicacionGPS> {
  const ts = ahora();
  const u: UbicacionGPS = {
    id: nuevoId(),
    proyecto_id: proyectoId,
    latitud,
    longitud,
    altitud_m: null,
    precision_m: null,
    origen: 'ajuste_manual',
    es_actual: 1,
    capturado_at: ts,
    device_id: getDeviceId(),
    created_at: ts,
    updated_at: ts,
  };
  await guardarYEncolar(db.ubicaciones, 'ubicaciones_gps', u);
  await marcarComoActual(proyectoId, u.id);
  return u;
}
