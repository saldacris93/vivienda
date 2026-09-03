// Mapas sin conexión: el operario encuadra el municipio/vereda que va a
// visitar y descarga los tiles por adelantado. Después, el mapa de cualquier
// vivienda de esa zona funciona sin señal (los sirve el Service Worker desde
// el caché 'osm-tiles').
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import L from 'leaflet';
import { db } from '../db';
import {
  BYTES_POR_TILE_APROX, MAX_TILES, Z_MAX, Z_MIN,
  borrarZona, cachesDisponible, contarTiles, descargarZona, type Progreso,
} from '../lib/mapasOffline';

const mb = (bytes: number) => `${Math.max(0.1, bytes / 1024 / 1024).toFixed(1)} MB`;

export default function MapasPage() {
  const contRef = useRef<HTMLDivElement>(null);
  const mapaRef = useRef<L.Map | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [tilesVista, setTilesVista] = useState(0);
  const [nombre, setNombre] = useState('');
  const [progreso, setProgreso] = useState<Progreso | null>(null);
  const [mensaje, setMensaje] = useState('');
  const zonas = useLiveQuery(() => db.zonas_mapa.orderBy('creado_at').reverse().toArray(), []);

  useEffect(() => {
    if (!contRef.current || mapaRef.current) return;
    const params = new URLSearchParams(location.search);
    const lat = Number(params.get('lat'));
    const lng = Number(params.get('lng'));
    const z = Number(params.get('z'));
    const mapa = L.map(contRef.current);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap',
    }).addTo(mapa);

    const alMover = () => setTilesVista(contarTiles(mapa.getBounds()));
    mapa.on('moveend', alMover);

    if (lat && lng) {
      mapa.setView([lat, lng], z || 13);
    } else {
      // Arrancar en la última vivienda con GPS; si no hay, vista de Colombia.
      void db.ubicaciones.filter((u) => u.es_actual === 1).first().then((u) => {
        if (mapaRef.current !== mapa) return;
        if (u) mapa.setView([u.latitud, u.longitud], 13);
        else mapa.setView([4.6, -74.1], 6);
      });
      mapa.setView([4.6, -74.1], 6);
    }

    mapaRef.current = mapa;
    return () => {
      mapa.remove();
      mapaRef.current = null;
    };
  }, []);

  const cabe = tilesVista > 0 && tilesVista <= MAX_TILES;
  const descargando = progreso !== null;

  async function descargar() {
    const mapa = mapaRef.current;
    if (!mapa || descargando) return;
    setMensaje('');
    abortRef.current = new AbortController();
    setProgreso({ hechos: 0, total: tilesVista, fallidos: 0 });
    try {
      const zona = await descargarZona(
        nombre.trim() || `Zona del ${new Date().toLocaleDateString('es-CO')}`,
        mapa.getBounds(),
        setProgreso,
        abortRef.current.signal
      );
      setNombre('');
      setMensaje(
        zona.tiles > 0
          ? `✅ Zona guardada: ${zona.tiles} tiles (${mb(zona.bytes)}). El mapa de esta área ya funciona sin señal.`
          : '⚠️ No se pudo descargar ningún tile. ¿Hay internet en este momento?'
      );
    } catch (err: any) {
      setMensaje(`⚠️ ${err?.message ?? 'No se pudo descargar la zona'}`);
    } finally {
      setProgreso(null);
      abortRef.current = null;
    }
  }

  function verZona(z: { norte: number; sur: number; este: number; oeste: number }) {
    mapaRef.current?.fitBounds(
      L.latLngBounds([z.sur, z.oeste], [z.norte, z.este])
    );
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  if (!cachesDisponible()) {
    return (
      <p className="aviso">
        Este navegador no permite guardar mapas sin conexión (se necesita HTTPS).
      </p>
    );
  }

  return (
    <>
      <h2 style={{ margin: '0 0 0.3rem' }}>Mapas sin conexión</h2>
      <p className="ayuda-mapas suave">
        Encuadra el municipio o la vereda que vas a visitar y descarga el mapa
        <b> antes de salir</b>, con internet. En campo, el mapa de esa zona
        funcionará aunque no haya señal.
      </p>

      <div ref={contRef} className="mapa mapa-general" />

      <div className="tarjeta">
        <label className="campo">Nombre de la zona
          <input
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            placeholder="Ej.: Cajamarca centro"
            disabled={descargando}
          />
        </label>

        {!descargando && (
          <p className="suave" style={{ margin: '0.6rem 0' }}>
            {cabe
              ? `Se descargará lo que ves en el mapa con todo el detalle (zoom ${Z_MIN}–${Z_MAX}): ${tilesVista} tiles, ≈ ${mb(tilesVista * BYTES_POR_TILE_APROX)}.`
              : tilesVista === 0
                ? 'Mueve el mapa hasta la zona que necesitas.'
                : `La zona visible es muy grande (${tilesVista} tiles; máximo ${MAX_TILES}). Acerca el mapa.`}
          </p>
        )}

        {descargando && (
          <div style={{ margin: '0.6rem 0' }}>
            <div className="progreso">
              <div style={{ width: `${(progreso!.hechos / Math.max(1, progreso!.total)) * 100}%` }} />
            </div>
            <p className="suave" style={{ margin: '0.4rem 0 0' }}>
              Descargando {progreso!.hechos} / {progreso!.total}
              {progreso!.fallidos > 0 && ` · ${progreso!.fallidos} fallidos`}
              … deja la pantalla abierta.
            </p>
          </div>
        )}

        {mensaje && <p className="aviso" style={{ marginTop: '0.5rem' }}>{mensaje}</p>}

        {!descargando ? (
          <button className="boton" disabled={!cabe} onClick={descargar}>
            ⬇ Descargar esta zona
          </button>
        ) : (
          <button className="boton peligro" onClick={() => abortRef.current?.abort()}>
            Cancelar descarga
          </button>
        )}
      </div>

      <h3 style={{ margin: '1.2rem 0 0.5rem' }}>Zonas guardadas</h3>
      {zonas?.length === 0 && (
        <p className="suave">Todavía no has descargado ninguna zona.</p>
      )}
      {zonas?.map((z) => (
        <div key={z.id} className="tarjeta">
          <div className="fila-sep">
            <h3 style={{ margin: 0 }}>{z.nombre}</h3>
            <span className="contador-chip">{mb(z.bytes)}</span>
          </div>
          <p className="suave" style={{ margin: '0.35rem 0 0.6rem' }}>
            {z.tiles} tiles · guardada el {new Date(z.creado_at).toLocaleDateString('es-CO')}
          </p>
          <div className="fila">
            <button className="boton secundario" style={{ flex: 1 }} onClick={() => verZona(z)}>
              🔍 Ver en el mapa
            </button>
            <button
              className="boton peligro"
              disabled={descargando}
              onClick={async () => {
                if (!confirm(`¿Borrar la zona "${z.nombre}" y liberar su espacio?`)) return;
                await borrarZona(z.id!);
              }}
            >
              🗑️
            </button>
          </div>
        </div>
      ))}

      <p className="suave" style={{ marginTop: '1rem', fontSize: '0.78rem' }}>
        Los mapas provienen del servidor gratuito de OpenStreetMap: descarga solo
        las zonas que realmente vas a visitar.
      </p>
    </>
  );
}
