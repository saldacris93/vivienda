// Pre-descarga de mapas por zona (municipio/vereda) para trabajar sin señal.
//
// Estrategia: los tiles se guardan por adelantado en el MISMO caché
// ('osm-tiles') que el Service Worker ya usa con CacheFirst para las zonas
// visitadas. Así los mapas existentes los sirven offline sin cambiar nada.
// En Dexie solo queda el registro de cada zona (para listar y borrar).
import L from 'leaflet';
import { db, ahora, type ZonaMapa } from '../db';

const CACHE_TILES = 'osm-tiles';
const SUBDOMINIOS = ['a', 'b', 'c'];

/** Rango de zoom que se descarga: desde vista de municipio hasta detalle de calle. */
export const Z_MIN = 11;
export const Z_MAX = 16;
/** Tope de tiles por zona: protege el almacenamiento del teléfono y respeta
 *  la política de uso del servidor público de OpenStreetMap. */
export const MAX_TILES = 3000;
/** Peso promedio observado de un tile de OSM, para estimar espacio. */
export const BYTES_POR_TILE_APROX = 15_000;

// ─── Matemática de tiles (Web Mercator) ───
function aTile(lat: number, lng: number, z: number) {
  const n = 2 ** z;
  const rad = (lat * Math.PI) / 180;
  return {
    x: Math.floor(((lng + 180) / 360) * n),
    y: Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n),
  };
}

function rangoDeZona(zona: ZonaMapa, z: number) {
  const n = 2 ** z;
  const a = aTile(zona.norte, zona.oeste, z);
  const b = aTile(zona.sur, zona.este, z);
  const acotar = (v: number) => Math.max(0, Math.min(n - 1, v));
  return {
    x0: acotar(Math.min(a.x, b.x)), x1: acotar(Math.max(a.x, b.x)),
    y0: acotar(Math.min(a.y, b.y)), y1: acotar(Math.max(a.y, b.y)),
  };
}

// La elección de subdominio replica la de Leaflet (abs(x+y) % 3) para que la
// URL guardada sea EXACTAMENTE la que el mapa pedirá después.
const urlTile = (z: number, x: number, y: number) =>
  `https://${SUBDOMINIOS[Math.abs(x + y) % SUBDOMINIOS.length]}.tile.openstreetmap.org/${z}/${x}/${y}.png`;

export function urlsDeZona(zona: ZonaMapa): string[] {
  const urls: string[] = [];
  for (let z = zona.z_min; z <= zona.z_max; z++) {
    const r = rangoDeZona(zona, z);
    for (let x = r.x0; x <= r.x1; x++) {
      for (let y = r.y0; y <= r.y1; y++) urls.push(urlTile(z, x, y));
    }
  }
  return urls;
}

export function contarTiles(bounds: L.LatLngBounds): number {
  return urlsDeZona(zonaDesdeBounds('', bounds)).length;
}

export function zonaDesdeBounds(nombre: string, bounds: L.LatLngBounds): ZonaMapa {
  return {
    nombre,
    norte: bounds.getNorth(), sur: bounds.getSouth(),
    este: bounds.getEast(), oeste: bounds.getWest(),
    z_min: Z_MIN, z_max: Z_MAX,
    tiles: 0, bytes: 0, creado_at: ahora(),
  };
}

export const cachesDisponible = () => typeof caches !== 'undefined';

// ─── Descarga ───
export interface Progreso {
  hechos: number;
  total: number;
  fallidos: number;
}

/**
 * Descarga los tiles de la zona al caché (3 a la vez, con pausa: uso
 * respetuoso del servidor público de OSM) y registra la zona en Dexie.
 * Los tiles ya cacheados no se vuelven a pedir.
 */
export async function descargarZona(
  nombre: string,
  bounds: L.LatLngBounds,
  onProgreso: (p: Progreso) => void,
  señal?: AbortSignal
): Promise<ZonaMapa> {
  const zona = zonaDesdeBounds(nombre, bounds);
  const urls = urlsDeZona(zona);
  if (urls.length > MAX_TILES) {
    throw new Error(`La zona es muy grande (${urls.length} tiles). Acerca el mapa un poco.`);
  }
  const cache = await caches.open(CACHE_TILES);
  const progreso: Progreso = { hechos: 0, total: urls.length, fallidos: 0 };
  let bytes = 0;
  let indice = 0;

  async function trabajador() {
    while (indice < urls.length) {
      if (señal?.aborted) throw new Error('descarga cancelada');
      const url = urls[indice++];
      try {
        if (!(await cache.match(url))) {
          const res = await fetch(url, { signal: señal });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          bytes += blob.size;
          await cache.put(url, new Response(blob, { headers: { 'Content-Type': 'image/png' } }));
          // Pausa corta entre peticiones: no martillar el servidor gratuito.
          await new Promise((r) => setTimeout(r, 60));
        }
      } catch (err) {
        if (señal?.aborted) throw err;
        progreso.fallidos += 1;
      }
      progreso.hechos += 1;
      onProgreso({ ...progreso });
    }
  }
  await Promise.all([trabajador(), trabajador(), trabajador()]);

  zona.tiles = urls.length - progreso.fallidos;
  zona.bytes = bytes;
  zona.id = (await db.zonas_mapa.add(zona)) as number;
  return zona;
}

/** Borra la zona y sus tiles, conservando los que otra zona también cubra. */
export async function borrarZona(id: number): Promise<void> {
  const zona = await db.zonas_mapa.get(id);
  if (!zona) return;
  const restantes = (await db.zonas_mapa.toArray()).filter((z) => z.id !== id);
  const conservar = new Set(restantes.flatMap((z) => urlsDeZona(z)));
  const cache = await caches.open(CACHE_TILES);
  for (const url of urlsDeZona(zona)) {
    if (!conservar.has(url)) await cache.delete(url);
  }
  await db.zonas_mapa.delete(id);
}
