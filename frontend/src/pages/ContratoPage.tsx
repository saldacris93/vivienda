import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, ahora, nuevoId, guardarYEncolar, type Proyecto } from '../db';
import { getDeviceId } from '../lib/device';
import { getSesion } from '../lib/auth';
import { sincronizar } from '../lib/sync';

export default function ContratoPage() {
  const { contratoId = '' } = useParams();
  const contrato = useLiveQuery(() => db.contratos.get(contratoId), [contratoId]);
  const proyectos = useLiveQuery(
    async () =>
      (await db.proyectos.where('contrato_id').equals(contratoId).toArray())
        .filter((p) => !p.deleted_at)
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
    [contratoId]
  );
  // Último % de avance reportado por vivienda, para la barra de la tarjeta.
  const avancePorProyecto = useLiveQuery(async () => {
    const mapa: Record<string, number> = {};
    await db.avances.each((a) => {
      if (a.deleted_at || a.porcentaje_avance == null) return;
      mapa[a.proyecto_id] = Math.max(mapa[a.proyecto_id] ?? 0, a.porcentaje_avance);
    });
    return mapa;
  }, [], {} as Record<string, number>);
  const [creando, setCreando] = useState(false);

  if (!contrato) return <p className="vacio">Cargando contrato…</p>;

  return (
    <>
      <div className="tarjeta">
        <div className="fila-sep">
          <h3>{contrato.codigo}</h3>
          <span className={`estado ${contrato.estado}`}>{contrato.estado}</span>
        </div>
        <div>{contrato.nombre}</div>
        <div className="suave">{contrato.entidad_contratante}</div>
      </div>

      <div className="fila-sep" style={{ margin: '1rem 0' }}>
        <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Viviendas ({proyectos?.length ?? 0})</h2>
        <button className="boton secundario" onClick={() => setCreando(!creando)}>
          {creando ? 'Cancelar' : '+ Nueva vivienda'}
        </button>
      </div>

      {creando && (
        <FormProyecto contratoId={contratoId} onListo={() => setCreando(false)} />
      )}

      {proyectos?.length === 0 && !creando && (
        <p className="vacio">Aún no hay viviendas registradas en este contrato.</p>
      )}

      {proyectos?.map((p) => {
        const avance = avancePorProyecto[p.id];
        return (
          <Link key={p.id} to={`/proyectos/${p.id}`} className="tarjeta">
            <div className="fila-sep">
              <h3>{p.codigo_interno || p.direccion || 'Sin dirección'}</h3>
              <span className={`estado ${p.estado}`}>{p.estado.replace('_', ' ')}</span>
            </div>
            <div className="suave">
              {[p.municipio, p.vereda_barrio, p.tipo_mejora].filter(Boolean).join(' · ') || '—'}
            </div>
            {avance != null && (
              <div className="progreso-mini">
                <div className="progreso"><div style={{ width: `${avance}%` }} /></div>
                <b>{avance}%</b>
              </div>
            )}
          </Link>
        );
      })}
    </>
  );
}

function FormProyecto({ contratoId, onListo }: { contratoId: string; onListo: () => void }) {
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setGuardando(true);
    const f = new FormData(e.currentTarget);
    const ts = ahora();
    const proyecto: Proyecto = {
      id: nuevoId(),
      contrato_id: contratoId,
      codigo_interno: String(f.get('codigo_interno') ?? '').trim() || null,
      direccion: String(f.get('direccion') ?? '').trim() || null,
      municipio: String(f.get('municipio') ?? '').trim() || null,
      vereda_barrio: String(f.get('vereda') ?? '').trim() || null,
      tipo_mejora: String(f.get('tipo_mejora') ?? '').trim() || null,
      estado: 'registrado',
      fecha_entrega: null,
      created_by: getSesion()?.uid ?? null,
      device_id: getDeviceId(),
      created_at: ts,
      updated_at: ts,
      deleted_at: null,
    };
    await guardarYEncolar(db.proyectos, 'proyectos_vivienda', proyecto);
    void sincronizar();
    onListo();
  }

  return (
    <form className="tarjeta formulario" onSubmit={guardar}>
      <div className="fila">
        <label className="campo" style={{ flex: 1 }}>Código interno
          <input name="codigo_interno" placeholder="V-001" />
        </label>
        <label className="campo" style={{ flex: 2 }}>Tipo de mejora
          <select name="tipo_mejora" defaultValue="">
            <option value="">— Seleccionar —</option>
            <option>Cocina</option>
            <option>Baño / saneamiento</option>
            <option>Cubierta / techo</option>
            <option>Pisos</option>
            <option>Muros</option>
            <option>Habitación adicional</option>
            <option>Integral</option>
          </select>
        </label>
      </div>
      <label className="campo">Dirección
        <input name="direccion" placeholder="Finca / dirección del inmueble" />
      </label>
      <div className="fila">
        <label className="campo" style={{ flex: 1 }}>Municipio
          <input name="municipio" />
        </label>
        <label className="campo" style={{ flex: 1 }}>Vereda / barrio
          <input name="vereda" />
        </label>
      </div>
      <button className="boton" disabled={guardando}>Guardar vivienda</button>
    </form>
  );
}
