// Pruebas de la API de gestión de usuarios (app.request, BD en memoria).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.VIVIENDA_DB = ':memory:';
process.env.TOKEN_SECRET = 'secreto-de-pruebas';
process.env.ADMIN_PASSWORD = 'ClaveAdmin#2026';
const { app } = await import('../src/app.js');

let tokenAdmin;
let tokenOperario;

const json = (metodo, ruta, cuerpo, token) =>
  app.request(ruta, {
    method: metodo,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });

before(async () => {
  const login = await json('POST', '/api/login', { usuario: 'admin', password: 'ClaveAdmin#2026' });
  assert.equal(login.status, 200);
  tokenAdmin = (await login.json()).token;

  const crear = await json('POST', '/api/usuarios', {
    usuario: 'operaria1', nombre: 'Operaria Uno', rol: 'operario', password: 'clave-op-123',
  }, tokenAdmin);
  assert.equal(crear.status, 201);

  const loginOp = await json('POST', '/api/login', { usuario: 'operaria1', password: 'clave-op-123' });
  assert.equal(loginOp.status, 200);
  tokenOperario = (await loginOp.json()).token;
});

test('sin token no se pueden listar usuarios', async () => {
  assert.equal((await json('GET', '/api/usuarios')).status, 401);
});

test('un operario NO puede gestionar usuarios (403)', async () => {
  assert.equal((await json('GET', '/api/usuarios', null, tokenOperario)).status, 403);
  const crear = await json('POST', '/api/usuarios', {
    usuario: 'intruso', nombre: 'X', password: 'clave1234',
  }, tokenOperario);
  assert.equal(crear.status, 403);
});

test('el admin lista usuarios sin exponer hashes', async () => {
  const res = await json('GET', '/api/usuarios', null, tokenAdmin);
  assert.equal(res.status, 200);
  const lista = await res.json();
  assert.ok(lista.length >= 2);
  assert.ok(lista.every((u) => u.password_hash === undefined));
});

test('el usuario creado puede iniciar sesión y el duplicado se rechaza', async () => {
  const dup = await json('POST', '/api/usuarios', {
    usuario: 'operaria1', nombre: 'Otra', password: 'clave1234',
  }, tokenAdmin);
  assert.equal(dup.status, 409);
});

test('usuario o contraseña inválidos se rechazan con mensaje claro', async () => {
  const malUsuario = await json('POST', '/api/usuarios', {
    usuario: 'AB', nombre: 'X', password: 'clave1234',
  }, tokenAdmin);
  assert.equal(malUsuario.status, 400);
  const malClave = await json('POST', '/api/usuarios', {
    usuario: 'valido.user', nombre: 'X', password: 'corta',
  }, tokenAdmin);
  assert.equal(malClave.status, 400);
});

test('resetear contraseña deja entrar con la nueva y no con la vieja', async () => {
  const lista = await (await json('GET', '/api/usuarios', null, tokenAdmin)).json();
  const op = lista.find((u) => u.usuario === 'operaria1');
  const patch = await json('PATCH', `/api/usuarios/${op.id}`, { password: 'clave-nueva-456' }, tokenAdmin);
  assert.equal(patch.status, 200);
  assert.equal((await json('POST', '/api/login', { usuario: 'operaria1', password: 'clave-op-123' })).status, 401);
  assert.equal((await json('POST', '/api/login', { usuario: 'operaria1', password: 'clave-nueva-456' })).status, 200);
});

test('desactivar impide el login; reactivar lo restaura', async () => {
  const lista = await (await json('GET', '/api/usuarios', null, tokenAdmin)).json();
  const op = lista.find((u) => u.usuario === 'operaria1');
  await json('PATCH', `/api/usuarios/${op.id}`, { activo: false }, tokenAdmin);
  assert.equal((await json('POST', '/api/login', { usuario: 'operaria1', password: 'clave-nueva-456' })).status, 401);
  await json('PATCH', `/api/usuarios/${op.id}`, { activo: true }, tokenAdmin);
  assert.equal((await json('POST', '/api/login', { usuario: 'operaria1', password: 'clave-nueva-456' })).status, 200);
});

test('el admin no puede desactivarse ni degradarse a sí mismo', async () => {
  const lista = await (await json('GET', '/api/usuarios', null, tokenAdmin)).json();
  const admin = lista.find((u) => u.usuario === 'admin');
  assert.equal((await json('PATCH', `/api/usuarios/${admin.id}`, { activo: false }, tokenAdmin)).status, 400);
  assert.equal((await json('PATCH', `/api/usuarios/${admin.id}`, { rol: 'operario' }, tokenAdmin)).status, 400);
});
