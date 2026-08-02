import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, ahora, nuevoId, guardarYEncolar, type Contrato } from '../db';
import { sincronizar } from '../lib/sync';

export default function ContratosPage() {
  const contratos = useLiveQuery(() => db.contratos.orderBy('codigo').toArray(), []);
  const proyectosPorContrato = useLiveQuery(async () => {
    const conteo: Record<string, number> = {};
    await db.proyectos.each((p) => {
      if (!p.deleted_at) conteo[p.contrato_id] = (conteo[p.contrato_id] ?? 0) + 1;
    });
    return conteo;
  }, [], {} as Record<string, number>);
  const [creando, setCreando] = useState(false);

  return (
    <>
      <div className="fila-sep" style={{ marginBottom: '1rem' }}>
        <h2 style={{ margin: 0 }}>Contratos</h2>
        <button className="boton secundario" onClick={() => setCreando(!creando)}>
          {creando ? 'Cancelar' : '+ Nuevo contrato'}
        </button>
      </div>

      {creando && <FormContrato onListo={() => setCreando(false)} />}

      {contratos?.length === 0 && (
        <p className="vacio">
          No hay contratos todavía.<br />
          Crea uno o toca el indicador de sincronización para traerlos del servidor.
        </p>
      )}

      {contratos?.map((c) => (
        <Link key={c.id} to={`/contratos/${c.id}`} className="tarjeta">
          <div className="fila-sep">
            <h3>{c.codigo}</h3>
            <span className={`estado ${c.estado}`}>{c.estado}</span>
          </div>
          <div>{c.nombre}</div>
          <div className="fila" style={{ marginTop: '0.45rem' }}>
            <span className="contador-chip">🏠 {proyectosPorContrato[c.id] ?? 0} viviendas</span>
            <span className="suave">{c.entidad_contratante ?? 'Sin entidad'}</span>
          </div>
        </Link>
      ))}
    </>
  );
}

function FormContrato({ onListo }: { onListo: () => void }) {
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setGuardando(true);
    const f = new FormData(e.currentTarget);
    const ts = ahora();
    const contrato: Contrato = {
      id: nuevoId(),
      codigo: String(f.get('codigo')).trim(),
      nombre: String(f.get('nombre')).trim(),
      entidad_contratante: String(f.get('entidad') ?? '').trim() || null,
      fecha_inicio: String(f.get('fecha_inicio')),
      fecha_fin: null,
      valor_total: f.get('valor') ? Number(f.get('valor')) : null,
      estado: 'activo',
      created_at: ts,
      updated_at: ts,
    };
    await guardarYEncolar(db.contratos, 'contratos', contrato);
    void sincronizar();
    onListo();
  }

  return (
    <form className="tarjeta formulario" onSubmit={guardar}>
      <label className="campo">Código del contrato *
        <input name="codigo" required placeholder="CTR-2026-002" />
      </label>
      <label className="campo">Nombre *
        <input name="nombre" required placeholder="Mejoramiento de vivienda…" />
      </label>
      <label className="campo">Entidad contratante
        <input name="entidad" placeholder="Alcaldía / Gobernación" />
      </label>
      <div className="fila">
        <label className="campo" style={{ flex: 1 }}>Fecha de inicio *
          <input name="fecha_inicio" type="date" required />
        </label>
        <label className="campo" style={{ flex: 1 }}>Valor total (COP)
          <input name="valor" type="number" min="0" step="1" />
        </label>
      </div>
      <button className="boton" disabled={guardando}>Guardar contrato</button>
    </form>
  );
}
