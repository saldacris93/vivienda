// Valida el dialecto PostgreSQL de la capa de datos con un Postgres real
// embebido (PGlite): upserts LWW, savepoints por fila, recálculo de ubicación
// vigente y normalización de tipos (boolean→0/1, timestamptz→ISO, DATE→texto,
// NUMERIC→number). Es la misma ruta de código que usa Neon/Supabase.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL = 'pglite://memoria';
process.env.TOKEN_SECRET = 'secreto-de-pruebas';
process.env.ADMIN_PASSWORD = 'clave-pruebas-123';
const { procesarSync } = await import('../src/sync.js');
const { uno } = await import('../src/basedatos.js');
const { app } = await import('../src/app.js');

const T0 = '2026-08-02T10:00:00.000Z';
const T1 = '2026-08-02T11:00:00.000Z';
const T2 = '2026-08-02T12:00:00.000Z';

const contrato = (extra = {}) => ({
  id: crypto.randomUUID(),
  codigo: `CTR-${crypto.randomUUID().slice(0, 8)}`,
  nombre: 'Contrato de prueba',
  valor_total: 850000000,
  fecha_inicio: '2026-01-01',
  estado: 'activo',
  created_at: T0,
  updated_at: T0,
  ...extra,
});

test('upsert idempotente y last-write-wins en Postgres', async () => {
  const c = contrato();
  await procesarSync({ cambios: { contratos: [c] } });
  await procesarSync({ cambios: { contratos: [c] } });
  assert.equal((await uno('SELECT COUNT(*) n FROM contratos WHERE id = ?', [c.id])).n, 1);

  await procesarSync({ cambios: { contratos: [{ ...c, nombre: 'Nuevo', updated_at: T2 }] } });
  await procesarSync({ cambios: { contratos: [{ ...c, nombre: 'Viejo', updated_at: T1 }] } });
  assert.equal((await uno('SELECT nombre FROM contratos WHERE id = ?', [c.id])).nombre, 'Nuevo');
});

test('una FK rota se rechaza sin tumbar el lote (savepoints)', async () => {
  const c = contrato();
  const huerfano = {
    id: crypto.randomUUID(), contrato_id: crypto.randomUUID(),
    estado: 'registrado', created_at: T0, updated_at: T0,
  };
  const r = await procesarSync({
    cambios: { contratos: [c], proyectos_vivienda: [huerfano] },
  });
  assert.deepEqual(r.aplicados.contratos, [c.id]);
  assert.equal(r.rechazados.length, 1);
  assert.equal(r.rechazados[0].id, huerfano.id);
});

test('solo una ubicación vigente por proyecto y tipos normalizados en el pull', async () => {
  const c = contrato();
  const p = { id: crypto.randomUUID(), contrato_id: c.id, estado: 'registrado', created_at: T0, updated_at: T0 };
  const ubic = (capturado_at) => ({
    id: crypto.randomUUID(), proyecto_id: p.id, latitud: 4.4389, longitud: -75.2322,
    origen: 'gps', es_actual: 1, capturado_at, created_at: T0, updated_at: T0,
  });
  const u1 = ubic(T1);
  const u2 = ubic(T2);
  await procesarSync({ cambios: { contratos: [c], proyectos_vivienda: [p], ubicaciones_gps: [u1, u2] } });

  const r = await procesarSync({ cambios: {} }); // pull completo
  const ubicaciones = r.servidor.ubicaciones_gps.filter((u) => u.proyecto_id === p.id);
  const vigentes = ubicaciones.filter((u) => u.es_actual === 1);
  assert.equal(vigentes.length, 1);
  assert.equal(vigentes[0].id, u2.id);

  // Normalización: la PWA espera exactamente estos formatos.
  const cPull = r.servidor.contratos.find((x) => x.id === c.id);
  assert.equal(typeof cPull.valor_total, 'number');
  assert.equal(cPull.valor_total, 850000000);
  assert.equal(cPull.fecha_inicio, '2026-01-01');
  assert.equal(cPull.updated_at, T0); // timestamptz vuelve como el ISO original
  assert.equal(typeof vigentes[0].latitud, 'number');
});

test('login y creación de usuarios vía API sobre Postgres', async () => {
  const login = await app.request('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usuario: 'admin', password: 'clave-pruebas-123' }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();

  const crear = (usuario) => app.request('/api/usuarios', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ usuario, nombre: 'Prueba PG', password: 'clave-larga-9' }),
  });
  assert.equal((await crear('operario.pg')).status, 201);
  // usuario duplicado: violación UNIQUE de Postgres detectada como 409
  assert.equal((await crear('operario.pg')).status, 409);
});
