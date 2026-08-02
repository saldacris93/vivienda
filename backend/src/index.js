import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { serve } from '@hono/node-server';
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { db, FOTOS_DIR } from './db.js';
import { procesarSync } from './sync.js';
import { firmarToken, verificarPassword, requiereAuth } from './auth.js';

const app = new Hono();
app.use('*', cors());

const PORT = Number(process.env.PORT ?? 8787);

app.get('/api/salud', (c) =>
  c.json({ ok: true, hora: new Date().toISOString() })
);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const limite = (maxSize) =>
  bodyLimit({ maxSize, onError: (c) => c.json({ error: 'payload demasiado grande' }, 413) });

// ─── Autenticación ───
app.post('/api/login', limite(16 * 1024), async (c) => {
  const { usuario, password } = await c.req.json().catch(() => ({}));
  if (!usuario || !password) {
    return c.json({ error: 'usuario y contraseña requeridos' }, 400);
  }
  const u = db
    .prepare('SELECT * FROM usuarios WHERE usuario = ? AND activo = 1')
    .get(String(usuario).trim().toLowerCase());
  if (!u || !verificarPassword(String(password), u.password_hash)) {
    // Pausa fija: encarece la fuerza bruta sin castigar al usuario legítimo.
    await new Promise((r) => setTimeout(r, 400));
    return c.json({ error: 'usuario o contraseña incorrectos' }, 401);
  }
  const token = firmarToken({ uid: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol });
  return c.json({ token, uid: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol });
});

// Todo lo demás de la API exige sesión válida (menos /api/salud y /api/login).
app.use('/api/sync', requiereAuth);
app.use('/api/fotos/*', requiereAuth);
app.use('/api/resumen', requiereAuth);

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
