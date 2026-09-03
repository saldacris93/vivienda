// Agregación de datos para el panel de supervisión. Todo se calcula sobre las
// tablas locales (Dexie): el pull de sincronización trae la base completa, así
// que el panel funciona igual con o sin señal.
import {
  db,
  type Contrato,
  type Proyecto,
  type Propietario,
  type UbicacionGPS,
  type EstadoProyecto,
} from '../db';

export interface ResumenProyecto {
  proyecto: Proyecto;
  propietario: Propietario | null;
  ubicacion: UbicacionGPS | null;
  /** Último porcentaje reportado en la bitácora (null si nunca se ha reportado). */
  avancePct: number | null;
  /** Fecha del último avance registrado, con o sin porcentaje. */
  fechaUltimoAvance: string | null;
  numAvances: number;
  numFotos: number;
}

export interface ResumenContrato {
  contrato: Contrato;
  proyectos: ResumenProyecto[];
  porEstado: Record<EstadoProyecto, number>;
  /** Promedio del último % de cada vivienda no anulada (sin reporte cuenta como 0). */
  avancePromedio: number | null;
  numFotos: number;
}

export const ESTADOS_PROYECTO: EstadoProyecto[] = [
  'registrado',
  'en_ejecucion',
  'entregado',
  'anulado',
];

export async function cargarResumen(): Promise<ResumenContrato[]> {
  const [contratos, proyectos, propietarios, ubicaciones, avances, fotos] = await Promise.all([
    db.contratos.orderBy('codigo').toArray(),
    db.proyectos.toArray(),
    db.propietarios.toArray(),
    db.ubicaciones.toArray(),
    db.avances.toArray(),
    db.fotos.toArray(),
  ]);

  // Índices por proyecto para no recorrer las tablas una vez por vivienda.
  const propPorProyecto = new Map<string, Propietario>();
  for (const p of propietarios) {
    const actual = propPorProyecto.get(p.proyecto_id);
    if (!actual || (p.es_beneficiario_principal === 1 && actual.es_beneficiario_principal !== 1)) {
      propPorProyecto.set(p.proyecto_id, p);
    }
  }

  const ubicPorProyecto = new Map<string, UbicacionGPS>();
  for (const u of ubicaciones) {
    if (u.es_actual === 1) ubicPorProyecto.set(u.proyecto_id, u);
  }

  interface AccAvance {
    pct: number | null;
    fechaPct: string;
    fechaUltimo: string | null;
    num: number;
  }
  const avancePorProyecto = new Map<string, AccAvance>();
  for (const a of avances) {
    if (a.deleted_at) continue;
    const acc =
      avancePorProyecto.get(a.proyecto_id) ??
      { pct: null, fechaPct: '', fechaUltimo: null, num: 0 };
    acc.num += 1;
    const orden = `${a.fecha}|${a.capturado_at}`;
    if (!acc.fechaUltimo || orden > acc.fechaUltimo) acc.fechaUltimo = orden;
    if (a.porcentaje_avance != null && orden > acc.fechaPct) {
      acc.pct = a.porcentaje_avance;
      acc.fechaPct = orden;
    }
    avancePorProyecto.set(a.proyecto_id, acc);
  }

  const fotosPorProyecto = new Map<string, number>();
  for (const f of fotos) {
    fotosPorProyecto.set(f.proyecto_id, (fotosPorProyecto.get(f.proyecto_id) ?? 0) + 1);
  }

  const resumenes: ResumenContrato[] = [];
  for (const contrato of contratos) {
    const propios = proyectos.filter((p) => p.contrato_id === contrato.id && !p.deleted_at);
    const porEstado: Record<EstadoProyecto, number> = {
      registrado: 0, en_ejecucion: 0, entregado: 0, anulado: 0,
    };
    const items: ResumenProyecto[] = propios.map((proyecto) => {
      porEstado[proyecto.estado] = (porEstado[proyecto.estado] ?? 0) + 1;
      const acc = avancePorProyecto.get(proyecto.id);
      return {
        proyecto,
        propietario: propPorProyecto.get(proyecto.id) ?? null,
        ubicacion: ubicPorProyecto.get(proyecto.id) ?? null,
        // Una vivienda entregada sin bitácora al día cuenta como 100%.
        avancePct: proyecto.estado === 'entregado' ? 100 : acc?.pct ?? null,
        fechaUltimoAvance: acc?.fechaUltimo ? acc.fechaUltimo.split('|')[0] : null,
        numAvances: acc?.num ?? 0,
        numFotos: fotosPorProyecto.get(proyecto.id) ?? 0,
      };
    });
    // Ordenar por código interno / dirección para lectura estable.
    items.sort((a, b) =>
      (a.proyecto.codigo_interno ?? a.proyecto.direccion ?? '').localeCompare(
        b.proyecto.codigo_interno ?? b.proyecto.direccion ?? ''
      )
    );

    const activos = items.filter((i) => i.proyecto.estado !== 'anulado');
    resumenes.push({
      contrato,
      proyectos: items,
      porEstado,
      avancePromedio: activos.length
        ? Math.round(activos.reduce((s, i) => s + (i.avancePct ?? 0), 0) / activos.length)
        : null,
      numFotos: items.reduce((s, i) => s + i.numFotos, 0),
    });
  }
  return resumenes;
}
