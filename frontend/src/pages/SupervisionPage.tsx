// Panel de supervisión (back-office): mapa general de viviendas, informe por
// contrato y exportación a Excel. Trabaja sobre los datos locales sincronizados,
// así que funciona con o sin señal; sincronizar antes trae lo último de campo.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { cargarResumen, ESTADOS_PROYECTO, type ResumenContrato } from '../lib/informes';
import { descargarXlsx, type Hoja } from '../lib/xlsx';
import MapaGeneral, { type PuntoMapa } from '../components/MapaGeneral';
import type { EstadoProyecto } from '../db';

const NOMBRE_ESTADO: Record<EstadoProyecto, string> = {
  registrado: 'Registradas',
  en_ejecucion: 'En ejecución',
  entregado: 'Entregadas',
  anulado: 'Anuladas',
};

const pesos = new Intl.NumberFormat('es-CO', {
  style: 'currency', currency: 'COP', maximumFractionDigits: 0,
});

export default function SupervisionPage() {
  const resumen = useLiveQuery(cargarResumen, []);
  const [contratoId, setContratoId] = useState('todos');
  const [estado, setEstado] = useState('todos');

  // Aplicar filtros sin recalcular la agregación completa.
  const filtrado: ResumenContrato[] = useMemo(() => {
    if (!resumen) return [];
    return resumen
      .filter((r) => contratoId === 'todos' || r.contrato.id === contratoId)
      .map((r) =>
        estado === 'todos'
          ? r
          : { ...r, proyectos: r.proyectos.filter((p) => p.proyecto.estado === estado) }
      )
      .filter((r) => r.proyectos.length > 0 || contratoId !== 'todos');
  }, [resumen, contratoId, estado]);

  const todos = filtrado.flatMap((r) => r.proyectos);
  const totales = {
    viviendas: todos.length,
    enEjecucion: todos.filter((p) => p.proyecto.estado === 'en_ejecucion').length,
    entregadas: todos.filter((p) => p.proyecto.estado === 'entregado').length,
    fotos: todos.reduce((s, p) => s + p.numFotos, 0),
  };
  const activas = todos.filter((p) => p.proyecto.estado !== 'anulado');
  const avanceGlobal = activas.length
    ? Math.round(activas.reduce((s, p) => s + (p.avancePct ?? 0), 0) / activas.length)
    : null;

  const puntos: PuntoMapa[] = filtrado.flatMap((r) =>
    r.proyectos
      .filter((p) => p.ubicacion)
      .map((p) => ({
        proyectoId: p.proyecto.id,
        latitud: p.ubicacion!.latitud,
        longitud: p.ubicacion!.longitud,
        titulo: p.proyecto.codigo_interno || p.proyecto.direccion || 'Vivienda',
        subtitulo: [r.contrato.codigo, p.proyecto.municipio].filter(Boolean).join(' · '),
        estado: p.proyecto.estado,
        avancePct: p.avancePct,
      }))
  );

  function exportarExcel() {
    const hojaResumen: Hoja = {
      nombre: 'Resumen contratos',
      filas: [
        ['Contrato', 'Nombre', 'Entidad', 'Estado', 'Valor total (COP)', 'Viviendas',
          ...ESTADOS_PROYECTO.map((e) => NOMBRE_ESTADO[e]), 'Avance promedio %', 'Fotos'],
        ...filtrado.map((r) => [
          r.contrato.codigo,
          r.contrato.nombre,
          r.contrato.entidad_contratante ?? '',
          r.contrato.estado,
          r.contrato.valor_total ?? '',
          r.proyectos.length,
          ...ESTADOS_PROYECTO.map((e) => r.proyectos.filter((p) => p.proyecto.estado === e).length),
          r.avancePromedio ?? '',
          r.numFotos,
        ]),
      ],
    };

    const hojaViviendas: Hoja = {
      nombre: 'Viviendas',
      filas: [
        ['Contrato', 'Código interno', 'Municipio', 'Vereda/Barrio', 'Dirección', 'Tipo de mejora',
          'Estado', 'Avance %', 'Último avance', 'Nº avances', 'Nº fotos',
          'Propietario', 'Documento', 'Teléfono', 'Latitud', 'Longitud'],
        ...filtrado.flatMap((r) =>
          r.proyectos.map((p) => [
            r.contrato.codigo,
            p.proyecto.codigo_interno ?? '',
            p.proyecto.municipio ?? '',
            p.proyecto.vereda_barrio ?? '',
            p.proyecto.direccion ?? '',
            p.proyecto.tipo_mejora ?? '',
            p.proyecto.estado,
            p.avancePct ?? '',
            p.fechaUltimoAvance ?? '',
            p.numAvances,
            p.numFotos,
            p.propietario ? `${p.propietario.nombres} ${p.propietario.apellidos}` : '',
            p.propietario ? `${p.propietario.tipo_documento} ${p.propietario.documento}` : '',
            p.propietario?.telefono ?? '',
            p.ubicacion?.latitud ?? '',
            p.ubicacion?.longitud ?? '',
          ])
        ),
      ],
    };

    const fecha = new Date().toISOString().slice(0, 10);
    descargarXlsx([hojaResumen, hojaViviendas], `informe-vivienda-${fecha}.xlsx`);
  }

  if (!resumen) return null;

  return (
    <>
      <div className="fila-sep" style={{ marginBottom: '0.8rem' }}>
        <h2 style={{ margin: 0 }}>Supervisión</h2>
        <button className="boton" onClick={exportarExcel} disabled={!filtrado.length}>
          ⬇ Exportar Excel
        </button>
      </div>

      <div className="fila" style={{ marginBottom: '0.8rem' }}>
        <select
          value={contratoId}
          onChange={(e) => setContratoId(e.target.value)}
          style={{ flex: 2, minWidth: '10rem' }}
          aria-label="Filtrar por contrato"
        >
          <option value="todos">Todos los contratos</option>
          {resumen.map((r) => (
            <option key={r.contrato.id} value={r.contrato.id}>
              {r.contrato.codigo} — {r.contrato.nombre}
            </option>
          ))}
        </select>
        <select
          value={estado}
          onChange={(e) => setEstado(e.target.value)}
          style={{ flex: 1, minWidth: '8rem' }}
          aria-label="Filtrar por estado"
        >
          <option value="todos">Todos los estados</option>
          {ESTADOS_PROYECTO.map((e) => (
            <option key={e} value={e}>{NOMBRE_ESTADO[e]}</option>
          ))}
        </select>
      </div>

      <div className="fila" style={{ marginBottom: '0.4rem' }}>
        <span className="contador-chip">🏠 {totales.viviendas} viviendas</span>
        <span className="contador-chip">🔨 {totales.enEjecucion} en ejecución</span>
        <span className="contador-chip">✅ {totales.entregadas} entregadas</span>
        {avanceGlobal != null && <span className="contador-chip">📈 {avanceGlobal}% avance</span>}
        <span className="contador-chip">📷 {totales.fotos} fotos</span>
      </div>

      <MapaGeneral puntos={puntos} />
      {puntos.length < todos.length && (
        <p className="suave" style={{ marginTop: 0 }}>
          {todos.length - puntos.length} vivienda(s) sin ubicación GPS no aparecen en el mapa.
        </p>
      )}

      {filtrado.length === 0 && (
        <p className="vacio">
          No hay datos para mostrar.<br />
          Sincroniza para traer la información de campo.
        </p>
      )}

      {filtrado.map((r) => (
        <section key={r.contrato.id} className="tarjeta">
          <div className="fila-sep">
            <h3 style={{ margin: 0 }}>
              <Link to={`/contratos/${r.contrato.id}`} style={{ color: 'inherit' }}>
                {r.contrato.codigo}
              </Link>{' '}
              <span className="suave">{r.contrato.nombre}</span>
            </h3>
            <span className={`estado ${r.contrato.estado}`}>{r.contrato.estado}</span>
          </div>

          <div className="fila" style={{ margin: '0.5rem 0' }}>
            {ESTADOS_PROYECTO.filter((e) => r.porEstado[e] > 0).map((e) => (
              <span key={e} className={`estado ${e}`}>
                {r.porEstado[e]} {NOMBRE_ESTADO[e].toLowerCase()}
              </span>
            ))}
            {r.contrato.valor_total != null && (
              <span className="suave">Valor: {pesos.format(r.contrato.valor_total)}</span>
            )}
          </div>

          {r.avancePromedio != null && (
            <div className="progreso-mini">
              <div className="progreso"><div style={{ width: `${r.avancePromedio}%` }} /></div>
              <b>{r.avancePromedio}%</b>
            </div>
          )}

          <div className="tabla-scroll">
            <table className="tabla-informe">
              <thead>
                <tr>
                  <th>Vivienda</th><th>Municipio</th><th>Propietario</th>
                  <th>Estado</th><th>Avance</th><th>Último avance</th><th>Fotos</th>
                </tr>
              </thead>
              <tbody>
                {r.proyectos.map((p) => (
                  <tr key={p.proyecto.id}>
                    <td>
                      <Link to={`/proyectos/${p.proyecto.id}`}>
                        {p.proyecto.codigo_interno || p.proyecto.direccion || 'Vivienda'}
                      </Link>
                    </td>
                    <td>{p.proyecto.municipio ?? '—'}</td>
                    <td>
                      {p.propietario
                        ? `${p.propietario.nombres} ${p.propietario.apellidos}`
                        : '—'}
                    </td>
                    <td><span className={`estado ${p.proyecto.estado}`}>{p.proyecto.estado.replace('_', ' ')}</span></td>
                    <td>{p.avancePct != null ? `${p.avancePct}%` : '—'}</td>
                    <td>{p.fechaUltimoAvance ?? '—'}</td>
                    <td>{p.numFotos}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </>
  );
}
