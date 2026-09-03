// Definición de la API (sin servidor): permite probar las rutas con app.request().
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { q, uno, run, esErrorUnique, esPostgres, FOTOS_DIR } from './basedatos.js';
import { procesarSync } from './sync.js';
import { r2Activo, subirR2, leerR2 } from './r2.js';
import { firmarToken, verificarPassword, hashPassword, requiereAuth } from './auth.js';

export const app = new Hono();
app.use('*', cors());

// Además de responder "estoy vivo", dice qué almacenamiento está activo:
// permite verificar de un vistazo que DATABASE_URL y R2_* quedaron bien
// configuradas (no expone ningún secreto).
app.get('/api/salud', (c) =>
  c.json({
    ok: true,
    hora: new Date().toISOString(),
    base_datos: esPostgres ? 'postgres (persistente)' : 'sqlite (disco local, efímero en Render)',
    fotos: r2Activo ? 'r2 (persistente)' : 'disco local (efímero en Render)',
  })
);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const limite = (maxSize) =>
  bodyLimit({ maxSize, onError: (c) => c.json({ error: 'payload demasiado grande' }, 413) });

/** Exige rol admin (usar SIEMPRE después de requiereAuth). */
const requiereAdmin = async (c, next) => {
  if (c.get('sesion')?.rol !== 'admin') {
    return c.json({ error: 'requiere rol de administrador' }, 403);
  }
  await next();
};

// ─── Autenticación ───
app.post('/api/login', limite(16 * 1024), async (c) => {
  const { usuario, password } = await c.req.json().catch(() => ({}));
  if (!usuario || !password) {
    return c.json({ error: 'usuario y contraseña requeridos' }, 400);
  }
  const u = await uno(
    'SELECT * FROM usuarios WHERE usuario = ? AND activo = 1',
    [String(usuario).trim().toLowerCase()]
  );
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
app.use('/api/usuarios', requiereAuth);
app.use('/api/usuarios/*', requiereAuth);

// ─── Gestión de usuarios (solo administradores) ───
const USUARIO_RE = /^[a-z0-9._-]{3,30}$/;
const publico = (u) => ({
  id: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol,
  activo: u.activo, created_at: u.created_at,
});

app.get('/api/usuarios', requiereAdmin, async (c) => {
  const filas = await q('SELECT * FROM usuarios ORDER BY activo DESC, usuario');
  return c.json(filas.map(publico));
});

app.post('/api/usuarios', requiereAdmin, limite(16 * 1024), async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const usuario = String(body.usuario ?? '').trim().toLowerCase();
  const nombre = String(body.nombre ?? '').trim();
  const rol = body.rol === 'admin' ? 'admin' : 'operario';
  const password = String(body.password ?? '');

  if (!USUARIO_RE.test(usuario)) {
    return c.json({ error: 'usuario inválido: 3-30 caracteres, solo minúsculas, números, punto, guion' }, 400);
  }
  if (!nombre) return c.json({ error: 'el nombre es obligatorio' }, 400);
  if (password.length < 8) {
    return c.json({ error: 'la contraseña debe tener al menos 8 caracteres' }, 400);
  }
  try {
    const fila = {
      id: crypto.randomUUID(),
      usuario, nombre, rol,
      activo: 1,
      created_at: new Date().toISOString(),
    };
    await run(
      `INSERT INTO usuarios (id, usuario, nombre, password_hash, rol, activo, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
      [fila.id, usuario, nombre, hashPassword(password), rol, fila.created_at]
    );
    return c.json(publico(fila), 201);
  } catch (err) {
    if (esErrorUnique(err)) {
      return c.json({ error: `el usuario "${usuario}" ya existe` }, 409);
    }
    throw err;
  }
});

app.patch('/api/usuarios/:id', requiereAdmin, limite(16 * 1024), async (c) => {
  const { id } = c.req.param();
  const body = await c.req.json().catch(() => ({}));
  const objetivo = await uno('SELECT * FROM usuarios WHERE id = ?', [id]);
  if (!objetivo) return c.json({ error: 'usuario no encontrado' }, 404);

  const sesion = c.get('sesion');
  // Guardas: nadie se bloquea a sí mismo ni se quita su propio rol de admin.
  if (id === sesion.uid && (body.activo === false || body.activo === 0)) {
    return c.json({ error: 'no puedes desactivar tu propia cuenta' }, 400);
  }
  if (id === sesion.uid && body.rol === 'operario') {
    return c.json({ error: 'no puedes quitarte tu propio rol de administrador' }, 400);
  }

  if (body.password !== undefined) {
    const password = String(body.password);
    if (password.length < 8) {
      return c.json({ error: 'la contraseña debe tener al menos 8 caracteres' }, 400);
    }
    await run('UPDATE usuarios SET password_hash = ? WHERE id = ?', [hashPassword(password), id]);
  }
  if (body.activo !== undefined) {
    await run('UPDATE usuarios SET activo = ? WHERE id = ?', [body.activo ? 1 : 0, id]);
  }
  if (body.nombre !== undefined && String(body.nombre).trim()) {
    await run('UPDATE usuarios SET nombre = ? WHERE id = ?', [String(body.nombre).trim(), id]);
  }
  if (body.rol === 'admin' || body.rol === 'operario') {
    await run('UPDATE usuarios SET rol = ? WHERE id = ?', [body.rol, id]);
  }
  return c.json(publico(await uno('SELECT * FROM usuarios WHERE id = ?', [id])));
});

// ─── Sincronización por lotes (idempotente) ───
app.post('/api/sync', limite(10 * 1024 * 1024), async (c) => {
  const body = await c.req.json();
  const resultado = await procesarSync(body);
  return c.json(resultado);
});

// ─── Fotos ───
// Con las variables R2_* configuradas van a Cloudflare R2 (persistente);
// sin ellas, al disco local (desarrollo / VPS). La clave es determinística:
// reintentar sobrescribe el mismo archivo, nunca duplica.
const claveFoto = (proyectoId, fotoId) => `fotos/${proyectoId}/${fotoId}.webp`;

app.put('/api/fotos/:proyectoId/:fotoId', limite(5 * 1024 * 1024), async (c) => {
  const { proyectoId, fotoId } = c.req.param();
  if (!UUID_RE.test(proyectoId) || !UUID_RE.test(fotoId)) {
    return c.json({ error: 'id inválido' }, 400);
  }
  const buf = Buffer.from(await c.req.arrayBuffer());
  if (!buf.length) return c.json({ error: 'cuerpo vacío' }, 400);

  if (r2Activo) {
    await subirR2(claveFoto(proyectoId, fotoId), buf, 'image/webp');
  } else {
    const ruta = join(FOTOS_DIR, proyectoId, `${fotoId}.webp`);
    await mkdir(dirname(ruta), { recursive: true });
    await writeFile(ruta, buf);
  }
  await run(
    'UPDATE fotos_evidencia SET archivo_subido = TRUE, tamano_bytes = ? WHERE id = ?',
    [buf.length, fotoId]
  );
  return c.json({ ok: true, bytes: buf.length });
});

app.get('/api/fotos/:proyectoId/:fotoId', async (c) => {
  const { proyectoId, fotoId } = c.req.param();
  if (!UUID_RE.test(proyectoId) || !UUID_RE.test(fotoId)) {
    return c.json({ error: 'id inválido' }, 400);
  }
  let buf;
  if (r2Activo) {
    buf = await leerR2(claveFoto(proyectoId, fotoId));
  } else {
    buf = await readFile(join(FOTOS_DIR, proyectoId, `${fotoId}.webp`)).catch(() => null);
  }
  if (!buf) return c.json({ error: 'no encontrada' }, 404);
  return c.body(buf, 200, {
    'Content-Type': 'image/webp',
    'Cache-Control': 'public, max-age=31536000, immutable',
  });
});

// ─── Consultas de apoyo para el panel/depuración ───
app.get('/api/resumen', async (c) => {
  const n = async (sql) => (await uno(sql)).n;
  return c.json({
    contratos: await n('SELECT COUNT(*) n FROM contratos'),
    proyectos: await n('SELECT COUNT(*) n FROM proyectos_vivienda WHERE deleted_at IS NULL'),
    propietarios: await n('SELECT COUNT(*) n FROM propietarios'),
    ubicaciones: await n('SELECT COUNT(*) n FROM ubicaciones_gps'),
    avances: await n('SELECT COUNT(*) n FROM avances_obra WHERE deleted_at IS NULL'),
    fotos: await n('SELECT COUNT(*) n FROM fotos_evidencia'),
    fotos_sin_archivo: await n('SELECT COUNT(*) n FROM fotos_evidencia WHERE NOT archivo_subido'),
  });
});
