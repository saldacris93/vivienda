import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db, ahora, nuevoId, guardarYEncolar,
  type Proyecto, type Propietario, type Avance, type EstadoProyecto,
} from '../db';
import { getDeviceId } from '../lib/device';
import { getSesion } from '../lib/auth';
import { sincronizar } from '../lib/sync';
import { capturarPosicion, guardarCapturaGPS, guardarAjusteManual } from '../lib/geo';
import { registrarFoto } from '../lib/fotos';
import MapaUbicacion from '../components/MapaUbicacion';
import FotoImg from '../components/FotoImg';
import SelectorFotos from '../components/SelectorFotos';

type Pestana = 'propietario' | 'ubicacion' | 'bitacora' | 'entrega';

export default function ProyectoPage() {
  const { proyectoId = '' } = useParams();
  const proyecto = useLiveQuery(() => db.proyectos.get(proyectoId), [proyectoId]);
  const [pestana, setPestana] = useState<Pestana>('bitacora');

  if (!proyecto) return <p className="vacio">Cargando vivienda…</p>;

  return (
    <>
      <div className="tarjeta">
        <div className="fila-sep">
          <h3>{proyecto.codigo_interno || proyecto.direccion || 'Vivienda'}</h3>
          <span className={`estado ${proyecto.estado}`}>{proyecto.estado.replace('_', ' ')}</span>
        </div>
        <div className="suave">
          {[proyecto.direccion, proyecto.municipio, proyecto.vereda_barrio]
            .filter(Boolean).join(' · ') || 'Sin dirección'}
          {proyecto.tipo_mejora ? ` · ${proyecto.tipo_mejora}` : ''}
        </div>
        <div className="suave" style={{ marginTop: 4 }}>
          <Link to={`/contratos/${proyecto.contrato_id}`}>← Volver al contrato</Link>
        </div>
      </div>

      <nav className="tabs">
        {(
          [
            ['bitacora', 'Bitácora'],
            ['ubicacion', 'Ubicación'],
            ['propietario', 'Propietario'],
            ['entrega', 'Entrega'],
          ] as [Pestana, string][]
        ).map(([id, titulo]) => (
          <button
            key={id}
            className={pestana === id ? 'activa' : ''}
            onClick={() => setPestana(id)}
          >
            {titulo}
          </button>
        ))}
      </nav>

      {pestana === 'propietario' && <TabPropietario proyectoId={proyectoId} />}
      {pestana === 'ubicacion' && <TabUbicacion proyectoId={proyectoId} />}
      {pestana === 'bitacora' && <TabBitacora proyectoId={proyectoId} />}
      {pestana === 'entrega' && <TabEntrega proyecto={proyecto} />}
    </>
  );
}

/* ─────────── Propietario ─────────── */

function TabPropietario({ proyectoId }: { proyectoId: string }) {
  const propietario = useLiveQuery(
    () => db.propietarios.where('proyecto_id').equals(proyectoId).first(),
    [proyectoId]
  );
  const [mensaje, setMensaje] = useState('');

  async function guardar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ts = ahora();
    const fila: Propietario = {
      id: propietario?.id ?? nuevoId(),
      proyecto_id: proyectoId,
      tipo_documento: String(f.get('tipo_documento')),
      documento: String(f.get('documento')).trim(),
      nombres: String(f.get('nombres')).trim(),
      apellidos: String(f.get('apellidos')).trim(),
      telefono: String(f.get('telefono') ?? '').trim() || null,
      email: String(f.get('email') ?? '').trim() || null,
      es_beneficiario_principal: 1,
      created_at: propietario?.created_at ?? ts,
      updated_at: ts,
    };
    await guardarYEncolar(db.propietarios, 'propietarios', fila);
    void sincronizar();
    setMensaje('Propietario guardado ✓');
    setTimeout(() => setMensaje(''), 2500);
  }

  return (
    <form className="tarjeta formulario" onSubmit={guardar}>
      <div className="fila">
        <label className="campo">Tipo doc.
          <select name="tipo_documento" defaultValue={propietario?.tipo_documento ?? 'CC'}>
            <option value="CC">CC</option>
            <option value="TI">TI</option>
            <option value="CE">CE</option>
            <option value="NIT">NIT</option>
          </select>
        </label>
        <label className="campo" style={{ flex: 1 }}>Documento *
          <input name="documento" required defaultValue={propietario?.documento ?? ''} inputMode="numeric" />
        </label>
      </div>
      <div className="fila">
        <label className="campo" style={{ flex: 1 }}>Nombres *
          <input name="nombres" required defaultValue={propietario?.nombres ?? ''} />
        </label>
        <label className="campo" style={{ flex: 1 }}>Apellidos *
          <input name="apellidos" required defaultValue={propietario?.apellidos ?? ''} />
        </label>
      </div>
      <div className="fila">
        <label className="campo" style={{ flex: 1 }}>Teléfono
          <input name="telefono" type="tel" defaultValue={propietario?.telefono ?? ''} />
        </label>
        <label className="campo" style={{ flex: 1 }}>Correo
          <input name="email" type="email" defaultValue={propietario?.email ?? ''} />
        </label>
      </div>
      <button className="boton">{propietario ? 'Actualizar' : 'Guardar'} propietario</button>
      {mensaje && <div className="aviso">{mensaje}</div>}
    </form>
  );
}

/* ─────────── Ubicación GPS ─────────── */

function TabUbicacion({ proyectoId }: { proyectoId: string }) {
  const ubicaciones = useLiveQuery(
    () => db.ubicaciones.where('proyecto_id').equals(proyectoId).toArray(),
    [proyectoId]
  );
  const actual = ubicaciones?.find((u) => u.es_actual === 1)
    ?? ubicaciones?.slice().sort((a, b) => (a.capturado_at < b.capturado_at ? 1 : -1))[0];
  const [capturando, setCapturando] = useState(false);
  const [error, setError] = useState('');

  async function capturar() {
    setCapturando(true);
    setError('');
    try {
      const pos = await capturarPosicion();
      await guardarCapturaGPS(proyectoId, pos);
      void sincronizar();
    } catch (err: any) {
      setError(
        err?.code === 1
          ? 'Permiso de ubicación denegado. Actívalo en el navegador.'
          : `No se pudo obtener la posición: ${err?.message ?? 'intenta a cielo abierto'}`
      );
    } finally {
      setCapturando(false);
    }
  }

  async function ajustar(lat: number, lng: number) {
    await guardarAjusteManual(proyectoId, lat, lng);
    void sincronizar();
  }

  return (
    <div className="tarjeta">
      {!actual && (
        <p className="suave" style={{ marginTop: 0 }}>
          Esta vivienda aún no tiene ubicación. El GPS funciona <b>sin internet</b>:
          captura la posición estando en el inmueble, a cielo abierto.
        </p>
      )}

      <button className="boton" onClick={capturar} disabled={capturando} style={{ width: '100%' }}>
        {capturando ? 'Obteniendo señal GPS…' : actual ? '📍 Volver a capturar GPS' : '📍 Capturar ubicación GPS'}
      </button>

      {error && <div className="error" style={{ marginTop: 8 }}>{error}</div>}

      {actual && (
        <>
          <p className="suave">
            Lat {actual.latitud.toFixed(6)} · Lng {actual.longitud.toFixed(6)}
            {actual.precision_m != null && <> · precisión ±{Math.round(actual.precision_m)} m</>}
            {' · '}origen: {actual.origen === 'gps' ? 'GPS' : 'ajuste manual'}
            {actual.precision_m != null && actual.precision_m > 20 && (
              <b> — precisión baja, reintenta a cielo abierto</b>
            )}
          </p>
          <MapaUbicacion
            latitud={actual.latitud}
            longitud={actual.longitud}
            precision_m={actual.precision_m}
            onAjuste={ajustar}
          />
          <p className="suave" style={{ marginBottom: 0 }}>
            Arrastra el marcador para ajustar la ubicación exacta del inmueble.
            Se guarda el historial de capturas ({ubicaciones?.length ?? 0}).
          </p>
        </>
      )}
    </div>
  );
}

/* ─────────── Bitácora de avances ─────────── */

function TabBitacora({ proyectoId }: { proyectoId: string }) {
  const avances = useLiveQuery(
    async () =>
      (await db.avances.where('proyecto_id').equals(proyectoId).toArray())
        .filter((a) => !a.deleted_at)
        .sort((a, b) => (a.fecha < b.fecha ? 1 : -1)),
    [proyectoId]
  );
  const fotos = useLiveQuery(
    () => db.fotos.where('proyecto_id').equals(proyectoId).toArray(),
    [proyectoId]
  );
  const [guardando, setGuardando] = useState(false);
  const [archivos, setArchivos] = useState<File[]>([]);

  function agregarArchivos(nuevos: File[]) {
    setArchivos((prev) => [...prev, ...nuevos]);
  }

  async function guardar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setGuardando(true);
    try {
      const f = new FormData(form);
      const ts = ahora();
      const avance: Avance = {
        id: nuevoId(),
        proyecto_id: proyectoId,
        fecha: String(f.get('fecha')),
        descripcion: String(f.get('descripcion')).trim(),
        porcentaje_avance: f.get('porcentaje') ? Number(f.get('porcentaje')) : null,
        actividad: String(f.get('actividad') ?? '').trim() || null,
        registrado_por: getSesion()?.uid ?? null,
        device_id: getDeviceId(),
        capturado_at: ts,
        created_at: ts,
        updated_at: ts,
        deleted_at: null,
      };
      await guardarYEncolar(db.avances, 'avances_obra', avance);

      for (const archivo of archivos) {
        await registrarFoto(archivo, { proyectoId, avanceId: avance.id, tipo: 'avance' });
      }
      setArchivos([]);
      form.reset();
      void sincronizar();
    } finally {
      setGuardando(false);
    }
  }

  return (
    <>
      <form className="tarjeta formulario" onSubmit={guardar}>
        <div className="fila">
          <label className="campo" style={{ flex: 1 }}>Fecha *
            <input name="fecha" type="date" required defaultValue={ahora().slice(0, 10)} />
          </label>
          <label className="campo" style={{ flex: 1 }}>% avance total
            <input name="porcentaje" type="number" min="0" max="100" step="1" />
          </label>
        </div>
        <label className="campo">Actividad
          <input name="actividad" placeholder="Ej: instalación de cubierta" />
        </label>
        <label className="campo">Descripción *
          <textarea name="descripcion" required placeholder="Qué se ejecutó hoy…" />
        </label>
        <label className="campo">Fotos de evidencia (se comprimen automáticamente)
          <SelectorFotos onArchivos={agregarArchivos} />
        </label>
        {archivos.length > 0 && (
          <>
            <div className="galeria">
              {archivos.map((a, i) => (
                <MiniaturaArchivo
                  key={`${a.name}-${a.lastModified}-${i}`}
                  archivo={a}
                  onQuitar={() => setArchivos((prev) => prev.filter((_, j) => j !== i))}
                />
              ))}
            </div>
            <div className="suave">
              {archivos.length} foto{archivos.length > 1 ? 's' : ''} lista{archivos.length > 1 ? 's' : ''} —
              puedes tomar o elegir más antes de registrar.
            </div>
          </>
        )}
        <button className="boton" disabled={guardando}>
          {guardando ? 'Guardando…' : 'Registrar avance'}
        </button>
      </form>

      {avances?.length === 0 && <p className="vacio">Sin avances registrados todavía.</p>}

      {avances?.map((a) => {
        const fotosAvance = fotos?.filter((ft) => ft.avance_id === a.id) ?? [];
        return (
          <div key={a.id} className="tarjeta">
            <div className="fila-sep">
              <h3>{a.fecha}{a.actividad ? ` — ${a.actividad}` : ''}</h3>
              {a.porcentaje_avance != null && <b>{a.porcentaje_avance}%</b>}
            </div>
            {a.porcentaje_avance != null && (
              <div className="progreso" style={{ margin: '0.4rem 0' }}>
                <div style={{ width: `${a.porcentaje_avance}%` }} />
              </div>
            )}
            <p style={{ margin: '0.4rem 0' }}>{a.descripcion}</p>
            {fotosAvance.length > 0 && (
              <div className="galeria">
                {fotosAvance.map((ft) => (
                  <FotoImg key={ft.id} fotoId={ft.id} proyectoId={proyectoId} />
                ))}
              </div>
            )}
            <div style={{ marginTop: '0.5rem' }}>
              <BotonAdjuntarFotos proyectoId={proyectoId} avanceId={a.id} />
            </div>
          </div>
        );
      })}
    </>
  );
}

/** Adjunta más fotos a un avance ya registrado: la cámara se abre directo en
 *  el móvil y cada toma se guarda y se sube al instante (offline: queda en cola). */
function BotonAdjuntarFotos({ proyectoId, avanceId }: { proyectoId: string; avanceId: string }) {
  const [agregando, setAgregando] = useState(false);

  async function onArchivos(archivos: File[]) {
    setAgregando(true);
    try {
      for (const archivo of archivos) {
        await registrarFoto(archivo, { proyectoId, avanceId, tipo: 'avance' });
      }
      void sincronizar();
    } finally {
      setAgregando(false);
    }
  }

  return (
    <SelectorFotos
      onArchivos={onArchivos}
      deshabilitado={agregando}
      etiquetaCamara={agregando ? 'Guardando…' : 'Tomar foto'}
    />
  );
}

/** Miniatura de un archivo aún no registrado, con botón para quitarlo. */
function MiniaturaArchivo({ archivo, onQuitar }: { archivo: File; onQuitar: () => void }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const u = URL.createObjectURL(archivo);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [archivo]);

  return (
    <div className="miniatura">
      {url && <img src={url} alt={archivo.name} />}
      <button type="button" aria-label="Quitar foto" onClick={onQuitar}>✕</button>
    </div>
  );
}

/* ─────────── Entrega y estado ─────────── */

function TabEntrega({ proyecto }: { proyecto: Proyecto }) {
  const fotosEntrega = useLiveQuery(
    async () =>
      (await db.fotos.where('proyecto_id').equals(proyecto.id).toArray())
        .filter((f) => f.tipo === 'entrega' || f.tipo === 'acta'),
    [proyecto.id]
  );
  const [mensaje, setMensaje] = useState('');
  const [archivos, setArchivos] = useState<File[]>([]);

  async function guardar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const estado = String(f.get('estado')) as EstadoProyecto;
    const actualizado: Proyecto = {
      ...proyecto,
      estado,
      fecha_entrega:
        estado === 'entregado'
          ? String(f.get('fecha_entrega') || ahora().slice(0, 10))
          : null,
      updated_at: ahora(),
    };
    await guardarYEncolar(db.proyectos, 'proyectos_vivienda', actualizado);

    for (const archivo of archivos) {
      await registrarFoto(archivo, { proyectoId: proyecto.id, tipo: 'entrega' });
    }
    setArchivos([]);
    void sincronizar();
    setMensaje('Estado actualizado ✓');
    setTimeout(() => setMensaje(''), 2500);
  }

  return (
    <form className="tarjeta formulario" onSubmit={guardar}>
      <label className="campo">Estado del proyecto
        <select name="estado" defaultValue={proyecto.estado}>
          <option value="registrado">Registrado</option>
          <option value="en_ejecucion">En ejecución</option>
          <option value="entregado">Entregado</option>
          <option value="anulado">Anulado</option>
        </select>
      </label>
      <label className="campo">Fecha de entrega (si aplica)
        <input name="fecha_entrega" type="date" defaultValue={proyecto.fecha_entrega ?? ''} />
      </label>
      <label className="campo">Fotos de entrega / acta firmada
        <SelectorFotos onArchivos={(nuevos) => setArchivos((prev) => [...prev, ...nuevos])} />
      </label>
      {archivos.length > 0 && (
        <div className="galeria">
          {archivos.map((a, i) => (
            <MiniaturaArchivo
              key={`${a.name}-${a.lastModified}-${i}`}
              archivo={a}
              onQuitar={() => setArchivos((prev) => prev.filter((_, j) => j !== i))}
            />
          ))}
        </div>
      )}
      <button className="boton">Guardar estado</button>
      {mensaje && <div className="aviso">{mensaje}</div>}

      {fotosEntrega && fotosEntrega.length > 0 && (
        <div className="galeria">
          {fotosEntrega.map((ft) => (
            <FotoImg key={ft.id} fotoId={ft.id} proyectoId={proyecto.id} />
          ))}
        </div>
      )}
    </form>
  );
}
