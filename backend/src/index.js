import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { serve } from '@hono/node-server';
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { db, FOTOS_DIR } from './db.js';
import { procesarSync } from './sync.js';

const app = new Hono();
app.use('*', cors());

const PORT = Number(process.env.PORT ?? 8787);

app.get('/api/salud', (c) =>
  c.json({ ok: true, hora: new Date().toISOString() })
);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const limite = (maxSize) =>
  bodyLimit({ maxSize, onError: (c) => c.json({ error: 'payload demasiado grande' }, 413) });

// ─── Sincronización por lotes (idempotente) ───
app.post('/api/sync', limite(10 * 1024 * 1024), async (c) => {
  const body = await c.req.json();
  const resultado = procesarSync(body);
  return c.json(resultado);
});

// ─── Fotos: subida binaria directa (en producción sería URL prefirmada a R2) ───
// La clave es determinística: reintentar sobrescribe el mismo archivo, nunca duplica.
app.put('/api/fotos/:proyectoId/:fotoId', limite(5 * 1024 * 1024), async (c) => {
  const { proyectoId, fotoId } = c.req.param();
  if (!UUID_RE.test(proyectoId) || !UUID_RE.test(fotoId)) {
    return c.json({ error: 'id inválido' }, 400);
  }
  const buf = Buffer.from(await c.req.arrayBuffer());
  if (!buf.length) return c.json({ error: 'cuerpo vacío' }, 400);

  const ruta = join(FOTOS_DIR, proyectoId, `${fotoId}.webp`);
  await mkdir(dirname(ruta), { recursive: true });
  await writeFile(ruta, buf);
  db.prepare(
    'UPDATE fotos_evidencia SET archivo_subido = 1, tamano_bytes = ? WHERE id = ?'
  ).run(buf.length, fotoId);
  return c.json({ ok: true, bytes: buf.length });
});

app.get('/api/fotos/:proyectoId/:fotoId', async (c) => {
  const { proyectoId, fotoId } = c.req.param();
  if (!UUID_RE.test(proyectoId) || !UUID_RE.test(fotoId)) {
    return c.json({ error: 'id inválido' }, 400);
  }
  try {
    const buf = await readFile(join(FOTOS_DIR, proyectoId, `${fotoId}.webp`));
    return c.body(buf, 200, {
      'Content-Type': 'image/webp',
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
  } catch {
    return c.json({ error: 'no encontrada' }, 404);
  }
});

// ─── Consultas de apoyo para el panel/depuración ───
app.get('/api/resumen', (c) => {
  const q = (sql) => db.prepare(sql).get();
  return c.json({
    contratos: q('SELECT COUNT(*) n FROM contratos').n,
    proyectos: q('SELECT COUNT(*) n FROM proyectos_vivienda WHERE deleted_at IS NULL').n,
    propietarios: q('SELECT COUNT(*) n FROM propietarios').n,
    ubicaciones: q('SELECT COUNT(*) n FROM ubicaciones_gps').n,
    avances: q('SELECT COUNT(*) n FROM avances_obra WHERE deleted_at IS NULL').n,
    fotos: q('SELECT COUNT(*) n FROM fotos_evidencia').n,
    fotos_sin_archivo: q('SELECT COUNT(*) n FROM fotos_evidencia WHERE archivo_subido = 0').n,
  });
});

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`API de Vivienda escuchando en http://localhost:${info.port}`);
});
