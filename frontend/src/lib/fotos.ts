// Captura y compresión de fotos: WebP ~250 KB en el cliente antes de guardar.
import imageCompression from 'browser-image-compression';
import {
  db, ahora, nuevoId, guardarYEncolar,
  type FotoEvidencia, type TipoFoto,
} from '../db';
import { getDeviceId } from './device';
import { apiUrl } from './api';

export async function comprimirFoto(file: File): Promise<Blob> {
  return imageCompression(file, {
    maxSizeMB: 0.25,
    maxWidthOrHeight: 1600,
    fileType: 'image/webp',
    initialQuality: 0.8,
    useWebWorker: true,
  });
}

interface RegistrarFotoOpts {
  proyectoId: string;
  avanceId?: string | null;
  tipo?: TipoFoto;
  coords?: { latitud: number; longitud: number } | null;
}

/** Comprime, guarda el Blob local y encola metadatos + subida. Todo offline. */
export async function registrarFoto(file: File, opts: RegistrarFotoOpts): Promise<FotoEvidencia> {
  const blob = await comprimirFoto(file);
  const id = nuevoId();
  const ts = ahora();
  const foto: FotoEvidencia = {
    id,
    avance_id: opts.avanceId ?? null,
    proyecto_id: opts.proyectoId,
    tipo: opts.tipo ?? 'avance',
    r2_key: `fotos/${opts.proyectoId}/${id}.webp`,
    mime_type: 'image/webp',
    tamano_bytes: blob.size,
    latitud: opts.coords?.latitud ?? null,
    longitud: opts.coords?.longitud ?? null,
    capturado_at: ts,
    device_id: getDeviceId(),
    created_at: ts,
    updated_at: ts,
  };
  await db.fotos_blobs.put({
    foto_id: id,
    proyecto_id: opts.proyectoId,
    blob,
    sync_status: 'pendiente',
  });
  await guardarYEncolar(db.fotos, 'fotos_evidencia', foto);
  return foto;
}

/** URL para mostrar la foto: Blob local si existe; si no, el servidor. */
export async function urlDeFoto(fotoId: string, proyectoId: string): Promise<string> {
  const local = await db.fotos_blobs.get(fotoId);
  if (local?.blob) return URL.createObjectURL(local.blob);
  return apiUrl(`/api/fotos/${proyectoId}/${fotoId}`);
}
