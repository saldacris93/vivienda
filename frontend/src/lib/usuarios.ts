// Cliente de la API de gestión de usuarios (solo administradores, requiere señal).
import { apiUrl } from './api';
import { encabezadosAuth } from './auth';

export interface UsuarioAdmin {
  id: string;
  usuario: string;
  nombre: string;
  rol: 'admin' | 'operario';
  activo: number;
  created_at: string;
}

async function pedir<T>(ruta: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiUrl(ruta), {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...encabezadosAuth(),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new Error('Sin conexión: la gestión de usuarios requiere internet.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error ?? `Error HTTP ${res.status}`);
  return data as T;
}

export const listarUsuarios = () => pedir<UsuarioAdmin[]>('/api/usuarios');

export const crearUsuario = (datos: {
  usuario: string; nombre: string; rol: string; password: string;
}) => pedir<UsuarioAdmin>('/api/usuarios', { method: 'POST', body: JSON.stringify(datos) });

export const actualizarUsuario = (
  id: string,
  cambios: { password?: string; activo?: boolean; nombre?: string; rol?: string }
) => pedir<UsuarioAdmin>(`/api/usuarios/${id}`, { method: 'PATCH', body: JSON.stringify(cambios) });

/** Contraseña legible de 12 caracteres (sin ambiguos como 0/O o 1/l). */
export function generarPassword(): string {
  const alfabeto = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => alfabeto[b % alfabeto.length]).join('');
}
