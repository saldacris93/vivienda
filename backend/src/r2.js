// Almacenamiento de fotos en Cloudflare R2 (S3-compatible) firmado con SigV4
// usando solo node:crypto — sin SDK. Se activa con las 4 variables R2_*; si
// faltan, app.js sigue guardando en el disco local (desarrollo / VPS).
//
// El servidor firma y reenvía (proxy): el navegador nunca habla con R2, así
// que no hay que configurar CORS en el bucket ni exponer credenciales.
import { createHash, createHmac } from 'node:crypto';

const CUENTA = process.env.R2_ACCOUNT_ID;
const CLAVE_ID = process.env.R2_ACCESS_KEY_ID;
const CLAVE_SECRETA = process.env.R2_SECRET_ACCESS_KEY;
const BUCKET = process.env.R2_BUCKET;

export const r2Activo = Boolean(CUENTA && CLAVE_ID && CLAVE_SECRETA && BUCKET);

const HOST = `${CUENTA}.r2.cloudflarestorage.com`;
const sha256hex = (datos) => createHash('sha256').update(datos).digest('hex');
const hmac = (clave, datos) => createHmac('sha256', clave).update(datos).digest();

function encabezadosFirmados(metodo, ruta, hashCuerpo) {
  const fecha = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); // 20260903T012345Z
  const dia = fecha.slice(0, 8);
  const alcance = `${dia}/auto/s3/aws4_request`;
  const firmados = 'host;x-amz-content-sha256;x-amz-date';
  const canonica = [
    metodo,
    ruta,
    '', // sin query string
    `host:${HOST}\nx-amz-content-sha256:${hashCuerpo}\nx-amz-date:${fecha}\n`,
    firmados,
    hashCuerpo,
  ].join('\n');
  const porFirmar = ['AWS4-HMAC-SHA256', fecha, alcance, sha256hex(canonica)].join('\n');
  let k = hmac(`AWS4${CLAVE_SECRETA}`, dia);
  for (const parte of ['auto', 's3', 'aws4_request']) k = hmac(k, parte);
  const firma = createHmac('sha256', k).update(porFirmar).digest('hex');
  return {
    'x-amz-date': fecha,
    'x-amz-content-sha256': hashCuerpo,
    Authorization:
      `AWS4-HMAC-SHA256 Credential=${CLAVE_ID}/${alcance}, ` +
      `SignedHeaders=${firmados}, Signature=${firma}`,
  };
}

const rutaDe = (clave) => `/${BUCKET}/${clave.split('/').map(encodeURIComponent).join('/')}`;

export async function subirR2(clave, buf, contentType = 'image/webp') {
  const ruta = rutaDe(clave);
  const res = await fetch(`https://${HOST}${ruta}`, {
    method: 'PUT',
    headers: { ...encabezadosFirmados('PUT', ruta, sha256hex(buf)), 'Content-Type': contentType },
    body: buf,
  });
  if (!res.ok) {
    throw new Error(`R2 PUT ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
}

/** Devuelve el binario, o null si el objeto no existe. */
export async function leerR2(clave) {
  const ruta = rutaDe(clave);
  const res = await fetch(`https://${HOST}${ruta}`, {
    headers: encabezadosFirmados('GET', ruta, sha256hex('')),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`R2 GET ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
