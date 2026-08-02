// Pruebas de autenticación (hash de contraseñas y tokens firmados).
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Secreto fijo por env ANTES del import dinámico (ver pruebas-aisladas: los
// imports estáticos se evalúan primero y leerían/crearían data/secret.key).
process.env.TOKEN_SECRET = 'secreto-de-pruebas';
const { hashPassword, verificarPassword, firmarToken, verificarToken } =
  await import('../src/auth.js');

test('la contraseña correcta verifica y la incorrecta no', () => {
  const guardado = hashPassword('MiClave#2026');
  assert.equal(verificarPassword('MiClave#2026', guardado), true);
  assert.equal(verificarPassword('otraClave', guardado), false);
  assert.equal(verificarPassword('', guardado), false);
});

test('dos hashes de la misma contraseña son distintos (salt aleatorio)', () => {
  assert.notEqual(hashPassword('igual'), hashPassword('igual'));
});

test('un token firmado se verifica y conserva el payload', () => {
  const token = firmarToken({ uid: 'u1', usuario: 'admin', rol: 'admin' });
  const sesion = verificarToken(token);
  assert.equal(sesion.uid, 'u1');
  assert.equal(sesion.usuario, 'admin');
  assert.ok(sesion.exp > Date.now());
});

test('un token adulterado se rechaza', () => {
  const token = firmarToken({ uid: 'u1' });
  const [datos, firma] = token.split('.');
  const payloadFalso = Buffer.from(JSON.stringify({ uid: 'atacante', exp: Date.now() + 1e9 }))
    .toString('base64url');
  assert.equal(verificarToken(`${payloadFalso}.${firma}`), null);
  assert.equal(verificarToken(`${datos}.firmainventada`), null);
  assert.equal(verificarToken('basura'), null);
  assert.equal(verificarToken(null), null);
});

test('un token vencido se rechaza', () => {
  const token = firmarToken({ uid: 'u1' }, -1); // venció ayer
  assert.equal(verificarToken(token), null);
});
