// Pantalla de inicio de sesión. También se usa como superposición cuando la
// sesión vence: en ese caso se puede descartar para seguir trabajando offline.
import { useState } from 'react';
import { iniciarSesion, type Sesion } from '../lib/auth';

interface Props {
  onLogin: (sesion: Sesion) => void;
  superpuesta?: boolean;
  onSeguirOffline?: () => void;
}

export default function LoginPage({ onLogin, superpuesta, onSeguirOffline }: Props) {
  const [error, setError] = useState('');
  const [entrando, setEntrando] = useState(false);

  async function entrar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setEntrando(true);
    setError('');
    try {
      const sesion = await iniciarSesion(
        String(f.get('usuario')).trim(),
        String(f.get('password'))
      );
      onLogin(sesion);
    } catch (err: any) {
      setError(
        navigator.onLine
          ? err?.message ?? 'Error al iniciar sesión'
          : 'Se necesita conexión a internet para iniciar sesión.'
      );
    } finally {
      setEntrando(false);
    }
  }

  return (
    <div className="login-fondo">
      <form className="login-tarjeta formulario" onSubmit={entrar}>
        <div className="login-logo">🏠</div>
        <h2 style={{ margin: '0 0 0.2rem', textAlign: 'center' }}>Mejoramiento de Vivienda</h2>
        <p className="suave" style={{ textAlign: 'center', margin: '0 0 0.6rem' }}>
          {superpuesta
            ? 'Tu sesión venció. Vuelve a entrar para seguir sincronizando.'
            : 'Ingresa con tu usuario de operario'}
        </p>
        <label className="campo">Usuario
          <input name="usuario" required autoComplete="username" autoCapitalize="none" />
        </label>
        <label className="campo">Contraseña
          <input name="password" type="password" required autoComplete="current-password" />
        </label>
        {error && <div className="error">{error}</div>}
        <button className="boton" disabled={entrando}>
          {entrando ? 'Entrando…' : 'Iniciar sesión'}
        </button>
        {superpuesta && (
          <button type="button" className="boton secundario" onClick={onSeguirOffline}>
            Seguir trabajando sin conexión
          </button>
        )}
        <p className="suave" style={{ textAlign: 'center', margin: 0, fontSize: '0.78rem' }}>
          La primera vez se necesita internet; después la app funciona offline.
        </p>
      </form>
    </div>
  );
}
