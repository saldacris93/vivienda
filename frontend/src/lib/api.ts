// Base de la API. En desarrollo queda vacía (rutas relativas → proxy de Vite).
// En producción (GitHub Pages) se inyecta VITE_API_URL en el build para apuntar
// al backend hospedado (Render, VPS, túnel, etc.).
export const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');

export const apiUrl = (ruta: string) => `${API_BASE}${ruta}`;
