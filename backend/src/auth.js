// Autenticación: contraseñas con scrypt y tokens firmados HMAC-SHA256.
// Sin dependencias externas (todo node:crypto). El token dura 30 días para que
// el operario entre una vez con señal y luego trabaje offline sin fricción.
import {
  scryptSync, randomBytes, timingSafeEqual, createHmac,
} from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
const SECRET_FILE = join(DATA_DIR, 'secret.key');

function obtenerSecreto() {
  if (process.env.TOKEN_SECRET) return process.env.TOKEN_SECRET;
  mkdirSync(DATA_DIR, { recursive: true });
  if (existsSync(SECRET_FILE)) return readFileSync(SECRET_FILE, 'utf8').trim();
  const secreto = randomBytes(32).toString('hex');
  writeFileSync(SECRET_FILE, secreto);
  return secreto;
}
const SECRETO = obtenerSecreto();

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verificarPassword(password, guardado) {
  const [salt, hash] = String(guardado).split(':');
  if (!salt || !hash) return false;
  const calculado = scryptSync(password, salt, 64);
  const original = Buffer.from(hash, 'hex');
  return calculado.length === original.length && timingSafeEqual(calculado, original);
}

export function firmarToken(payload, diasValidez = 30) {
  const cuerpo = { ...payload, exp: Date.now() + diasValidez * 24 * 60 * 60 * 1000 };
  const datos = Buffer.from(JSON.stringify(cuerpo)).toString('base64url');
  const firma = createHmac('sha256', SECRETO).update(datos).digest('base64url');
  return `${datos}.${firma}`;
}

export function verificarToken(token) {
  if (typeof token !== 'string') return null;
  const [datos, firma] = token.split('.');
  if (!datos || !firma) return null;
  const esperada = createHmac('sha256', SECRETO).update(datos).digest();
  let dada;
  try {
    dada = Buffer.from(firma, 'base64url');
  } catch {
    return null;
  }
  if (esperada.length !== dada.length || !timingSafeEqual(esperada, dada)) return null;
  try {
    const cuerpo = JSON.parse(Buffer.from(datos, 'base64url').toString());
    if (!cuerpo.exp || cuerpo.exp < Date.now()) return null;
    return cuerpo;
  } catch {
    return null;
  }
}

/** Middleware de Hono: exige `Authorization: Bearer <token>` válido. */
export const requiereAuth = async (c, next) => {
  const encabezado = c.req.header('Authorization') ?? '';
  const token = encabezado.startsWith('Bearer ') ? encabezado.slice(7) : null;
  const sesion = token ? verificarToken(token) : null;
  if (!sesion) return c.json({ error: 'no autorizado' }, 401);
  c.set('sesion', sesion);
  await next();
};
