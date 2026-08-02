// Gestión de usuarios por línea de comandos.
//
//   node scripts/usuario.mjs crear <usuario> "<Nombre Completo>" [operario|admin] [contraseña]
//   node scripts/usuario.mjs password <usuario> [contraseña]
//   node scripts/usuario.mjs desactivar <usuario>
//   node scripts/usuario.mjs listar
//
// Si no se pasa contraseña, se genera una aleatoria y se muestra UNA sola vez.
import { randomBytes } from 'node:crypto';
import { db } from '../src/db.js';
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
    db.prepare(`
      INSERT INTO usuarios (id, usuario, nombre, password_hash, rol, activo, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?)
    `).run(crypto.randomUUID(), u, nombre, hashPassword(password), rol, new Date().toISOString());
    console.log(`Usuario creado: ${u} (${rol})`);
    console.log(`Contraseña: ${password}`);
    break;
  }
  case 'password': {
    const password = resto[0] ?? generarPassword();
    const r = db
      .prepare('UPDATE usuarios SET password_hash = ?, activo = 1 WHERE usuario = ?')
      .run(hashPassword(password), u);
    if (!r.changes) { console.error(`No existe el usuario ${u}`); process.exit(1); }
    console.log(`Contraseña de ${u} actualizada: ${password}`);
    break;
  }
  case 'desactivar': {
    const r = db.prepare('UPDATE usuarios SET activo = 0 WHERE usuario = ?').run(u);
    if (!r.changes) { console.error(`No existe el usuario ${u}`); process.exit(1); }
    console.log(`Usuario ${u} desactivado (no podrá iniciar sesión).`);
    break;
  }
  case 'listar': {
    for (const fila of db.prepare('SELECT usuario, nombre, rol, activo FROM usuarios').all()) {
      console.log(`${fila.activo ? '✓' : '✗'} ${fila.usuario}\t${fila.rol}\t${fila.nombre}`);
    }
    break;
  }
  default:
    console.error('Acciones: crear | password | desactivar | listar');
    process.exit(1);
}
