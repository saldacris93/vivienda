// Pruebas del motor de sincronización (node --test, BD en memoria).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// OJO: los `import` estáticos se evalúan ANTES que cualquier línea de código,
// así que la variable de entorno DEBE fijarse antes de un import DINÁMICO de
// db.js. Con import estático, db.js abriría la base real y el beforeEach
// (DELETE FROM …) la vaciaría — exactamente el accidente que ya ocurrió una vez.
process.env.VIVIENDA_DB = ':memory:';
const { db } = await import('../src/db.js');
const { procesarSync } = await import('../src/sync.js');

// Cinturón y tirantes: si por cualquier regresión la base NO es en memoria,
// abortar antes de tocar una sola fila.
{
  const bases = db.prepare('PRAGMA database_list').all();
  const archivo = bases.find((b) => b.name === 'main')?.file ?? '';
  if (archivo !== '') {
    throw new Error(
      `Las pruebas deben correr en ':memory:' pero la BD es "${archivo}". Abortando para no tocar datos reales.`
    );
  }
}

const T0 = '2026-08-02T10:00:00.000Z';
const T1 = '2026-08-02T11:00:00.000Z';
const T2 = '2026-08-02T12:00:00.000Z';

const contrato = (extra = {}) => ({
  id: crypto.randomUUID(),
  codigo: `CTR-${crypto.randomUUID().slice(0, 8)}`,
  nombre: 'Contrato de prueba',
  fecha_inicio: '2026-01-01',
  estado: 'activo',
  created_at: T0,
  updated_at: T0,
  ...extra,
});

const proyecto = (contratoId, extra = {}) => ({
  id: crypto.randomUUID(),
  contrato_id: contratoId,
  estado: 'registrado',
  created_at: T0,
  updated_at: T0,
  ...extra,
});

const ubicacion = (proyectoId, extra = {}) => ({
  id: crypto.randomUUID(),
  proyecto_id: proyectoId,
  latitud: 6.15,
  longitud: -75.37,
  origen: 'gps',
  es_actual: 1,
  capturado_at: T0,
  created_at: T0,
  updated_at: T0,
  ...extra,
});

beforeEach(() => {
  for (const t of ['fotos_evidencia', 'avances_obra', 'ubicaciones_gps', 'propietarios', 'proyectos_vivienda', 'contratos']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

test('aplicar el mismo lote dos veces es idempotente (no duplica)', async () => {
  const c = contrato();
  await procesarSync({ cambios: { contratos: [c] } });
  await procesarSync({ cambios: { contratos: [c] } });
  const n = db.prepare('SELECT COUNT(*) n FROM contratos').get().n;
  assert.equal(n, 1);
});

test('last-write-wins: una versión más vieja no pisa una más nueva', async () => {
  const c = contrato();
  await procesarSync({ cambios: { contratos: [{ ...c, nombre: 'Nuevo', updated_at: T2 }] } });
  await procesarSync({ cambios: { contratos: [{ ...c, nombre: 'Viejo', updated_at: T1 }] } });
  const fila = db.prepare('SELECT nombre FROM contratos WHERE id = ?').get(c.id);
  assert.equal(fila.nombre, 'Nuevo');
});

test('last-write-wins: una versión más nueva sí actualiza', async () => {
  const c = contrato();
  await procesarSync({ cambios: { contratos: [c] } });
  await procesarSync({ cambios: { contratos: [{ ...c, nombre: 'Editado', updated_at: T1 }] } });
  const fila = db.prepare('SELECT nombre FROM contratos WHERE id = ?').get(c.id);
  assert.equal(fila.nombre, 'Editado');
});

test('padres e hijos llegan en el mismo lote (orden de FKs)', async () => {
  const c = contrato();
  const p = proyecto(c.id);
  const r = await procesarSync({
    cambios: { proyectos_vivienda: [p], contratos: [c] }, // hijo listado primero a propósito
  });
  assert.deepEqual(r.aplicados.contratos, [c.id]);
  assert.deepEqual(r.aplicados.proyectos_vivienda, [p.id]);
  assert.equal(r.rechazados.length, 0);
});

test('FK rota se rechaza con motivo, sin tumbar el resto del lote', async () => {
  const c = contrato();
  const huerfano = proyecto(crypto.randomUUID()); // contrato inexistente
  const r = await procesarSync({ cambios: { contratos: [c], proyectos_vivienda: [huerfano] } });
  assert.deepEqual(r.aplicados.contratos, [c.id]);
  assert.equal(r.rechazados.length, 1);
  assert.equal(r.rechazados[0].id, huerfano.id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM proyectos_vivienda').get().n, 0);
});

test('codigo de contrato duplicado se rechaza, no duplica ni revienta', async () => {
  const c1 = contrato({ codigo: 'CTR-REPETIDO' });
  const c2 = contrato({ codigo: 'CTR-REPETIDO' }); // otro UUID, mismo código
  const r = await procesarSync({ cambios: { contratos: [c1, c2] } });
  assert.deepEqual(r.aplicados.contratos, [c1.id]);
  assert.equal(r.rechazados.length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM contratos').get().n, 1);
});

test('solo una ubicación queda vigente por proyecto (la de captura más reciente)', async () => {
  const c = contrato();
  const p = proyecto(c.id);
  const u1 = ubicacion(p.id, { capturado_at: T1 });
  const u2 = ubicacion(p.id, { capturado_at: T2 });
  await procesarSync({ cambios: { contratos: [c], proyectos_vivienda: [p], ubicaciones_gps: [u1] } });
  await procesarSync({ cambios: { ubicaciones_gps: [u2] } });
  const vigentes = db
    .prepare('SELECT id FROM ubicaciones_gps WHERE proyecto_id = ? AND es_actual = 1')
    .all(p.id);
  assert.equal(vigentes.length, 1);
  assert.equal(vigentes[0].id, u2.id);
});

test('pull incremental: solo devuelve lo posterior a last_pulled_at', async () => {
  const c1 = contrato({ updated_at: T0 });
  await procesarSync({ cambios: { contratos: [c1] } });
  const r1 = await procesarSync({ cambios: {} }); // pull completo
  assert.equal(r1.servidor.contratos.length, 1);

  const c2 = contrato({ updated_at: T2 });
  await procesarSync({ cambios: { contratos: [c2] } });
  const r2 = await procesarSync({ cambios: {}, last_pulled_at: T1 });
  assert.equal(r2.servidor.contratos.length, 1);
  assert.equal(r2.servidor.contratos[0].id, c2.id);
});
