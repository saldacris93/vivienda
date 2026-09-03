// Gestión de usuarios por línea de comandos.
//
//   node scripts/usuario.mjs crear <usuario> "<Nombre Completo>" [operario|admin] [contraseña]
//   node scripts/usuario.mjs password <usuario> [contraseña]
//   node scripts/usuario.mjs desactivar <usuario>
//   node scripts/usuario.mjs listar
//
// Si no se pasa contraseña, se genera una aleatoria y se muestra UNA sola vez.
// Con DATABASE_URL definida opera sobre PostgreSQL; sin ella, sobre el SQLite local.
import { randomBytes } from 'node:crypto';
import { q, run, cerrar } from '../src/basedatos.js';
import { hashPassword } from '../src/auth.js';

const [accion, usuario, ...resto] = process.argv.slice(2);
const u = usuario?.trim().toLowerCase();

function generarPassword() {
  // 12 caracteres legibles (sin ambiguos como 0/O, 1/l)
  const alfabeto = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from(randomBytes(12), (b) => alfabeto[b % alfabeto.length]).join('');
}

switch (accion) {
  case 'crear': {
    const [nombre, rol = 'operario', passArg] = resto;
    if (!u || !nombre) {
      console.error('Uso: node scripts/usuario.mjs crear <usuario> "<Nombre>" [rol] [contraseña]');
      process.exit(1);
    }
    const password = passArg ?? generarPassword();
    await run(
      `INSERT INTO usuarios (id, usuario, nombre, password_hash, rol, activo, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
      [crypto.randomUUID(), u, nombre, hashPassword(password), rol, new Date().toISOString()]
    );
    console.log(`Usuario creado: ${u} (${rol})`);
    console.log(`Contraseña: ${password}`);
    break;
  }
  case 'password': {
    const password = resto[0] ?? generarPassword();
    const r = await run(
      'UPDATE usuarios SET password_hash = ?, activo = 1 WHERE usuario = ?',
      [hashPassword(password), u]
    );
    if (!r.changes) { console.error(`No existe el usuario ${u}`); process.exit(1); }
    console.log(`Contraseña de ${u} actualizada: ${password}`);
    break;
  }
  case 'desactivar': {
    const r = await run('UPDATE usuarios SET activo = 0 WHERE usuario = ?', [u]);
    if (!r.changes) { console.error(`No existe el usuario ${u}`); process.exit(1); }
    console.log(`Usuario ${u} desactivado (no podrá iniciar sesión).`);
    break;
  }
  case 'listar': {
    for (const fila of await q('SELECT usuario, nombre, rol, activo FROM usuarios')) {
      console.log(`${fila.activo ? '✓' : '✗'} ${fila.usuario}\t${fila.rol}\t${fila.nombre}`);
    }
    break;
  }
  default:
    console.error('Acciones: crear | password | desactivar | listar');
    process.exit(1);
}

await cerrar();
