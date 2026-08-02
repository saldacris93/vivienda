// Sesión del operario: token firmado de 30 días guardado en localStorage.
// Se inicia sesión UNA vez con señal; después la app trabaja offline sin pedir
// credenciales. Si el token vence, los datos locales siguen intactos y solo se
// pide reingresar cuando haya conexión.
import { apiUrl } from './api';

export interface Sesion {
  token: string;
  uid: string;
  usuario: string;
  nombre: string;
  rol: string;
}

const CLAVE = 'vivienda_sesion';

export function getSesion(): Sesion | null {
  try {
    return JSON.parse(localStorage.getItem(CLAVE) ?? 'null');
  } catch {
    return null;
  }
}

export function cerrarSesion() {
  localStorage.removeItem(CLAVE);
}

export async function iniciarSesion(usuario: string, password: string): Promise<Sesion> {
  const res = await fetch(apiUrl('/api/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usuario, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error ?? `No se pudo iniciar sesión (HTTP ${res.status})`);
  }
  localStorage.setItem(CLAVE, JSON.stringify(data));
  return data as Sesion;
}

export function encabezadosAuth(): Record<string, string> {
  const s = getSesion();
  return s ? { Authorization: `Bearer ${s.token}` } : {};
}
