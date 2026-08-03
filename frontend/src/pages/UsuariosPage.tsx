// Administración de usuarios (solo rol admin). Requiere conexión: opera
// directamente contra la API, no pasa por la cola offline.
import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { getSesion } from '../lib/auth';
import {
  listarUsuarios, crearUsuario, actualizarUsuario, generarPassword,
  type UsuarioAdmin,
} from '../lib/usuarios';

export default function UsuariosPage() {
  const sesion = getSesion();
  if (sesion?.rol !== 'admin') return <Navigate to="/" replace />;
  return <PanelUsuarios uidActual={sesion.uid} />;
}

function PanelUsuarios({ uidActual }: { uidActual: string }) {
  const [usuarios, setUsuarios] = useState<UsuarioAdmin[] | null>(null);
  const [error, setError] = useState('');
  // Última clave generada: se muestra UNA vez para copiarla y entregarla.
  const [claveNueva, setClaveNueva] = useState<{ usuario: string; clave: string } | null>(null);
  const [creando, setCreando] = useState(false);

  async function cargar() {
    setError('');
    try {
      setUsuarios(await listarUsuarios());
    } catch (err: any) {
      setError(err.message);
    }
  }
  useEffect(() => {
    void cargar();
  }, []);

  async function crear(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setCreando(true);
    setError('');
    try {
      const clave = generarPassword();
      const nuevo = await crearUsuario({
        usuario: String(f.get('usuario')).trim().toLowerCase(),
        nombre: String(f.get('nombre')).trim(),
        rol: String(f.get('rol')),
        password: clave,
      });
      setClaveNueva({ usuario: nuevo.usuario, clave });
      form.reset();
      await cargar();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setCreando(false);
    }
  }

  async function resetearClave(u: UsuarioAdmin) {
    if (!confirm(`¿Generar una contraseña nueva para "${u.usuario}"? La anterior dejará de servir.`)) return;
    setError('');
    try {
      const clave = generarPassword();
      await actualizarUsuario(u.id, { password: clave });
      setClaveNueva({ usuario: u.usuario, clave });
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function alternarActivo(u: UsuarioAdmin) {
    const accion = u.activo ? 'desactivar' : 'reactivar';
    if (!confirm(`¿${accion === 'desactivar' ? 'Desactivar' : 'Reactivar'} a "${u.usuario}"?`)) return;
    setError('');
    try {
      await actualizarUsuario(u.id, { activo: !u.activo });
      await cargar();
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <>
      <h2 style={{ marginTop: 0 }}>Usuarios</h2>

      <form className="tarjeta formulario" onSubmit={crear}>
        <div className="fila">
          <label className="campo" style={{ flex: 1 }}>Usuario *
            <input
              name="usuario" required minLength={3} maxLength={30}
              pattern="[a-z0-9._\-]+" autoCapitalize="none"
              placeholder="jperez"
              title="Solo minúsculas, números, punto y guion"
            />
          </label>
          <label className="campo" style={{ flex: 1.4 }}>Nombre completo *
            <input name="nombre" required placeholder="Juan Pérez" />
          </label>
          <label className="campo">Rol
            <select name="rol" defaultValue="operario">
              <option value="operario">Operario</option>
              <option value="admin">Admin</option>
            </select>
          </label>
        </div>
        <button className="boton" disabled={creando}>
          {creando ? 'Creando…' : '+ Crear usuario (contraseña automática)'}
        </button>
      </form>

      {claveNueva && (
        <div className="aviso" style={{ marginBottom: '0.8rem' }}>
          Contraseña de <b>{claveNueva.usuario}</b>: <code style={{ fontSize: '1.05rem' }}>{claveNueva.clave}</code>
          <br />
          <span className="suave">Cópiala y entrégasela ahora — no se volverá a mostrar.</span>{' '}
          <button
            type="button" className="boton secundario"
            style={{ padding: '0.25rem 0.7rem', fontSize: '0.8rem' }}
            onClick={() => navigator.clipboard?.writeText(claveNueva.clave)}
          >
            Copiar
          </button>
        </div>
      )}

      {error && <div className="error" style={{ marginBottom: '0.8rem' }}>{error}</div>}
      {!usuarios && !error && <p className="vacio">Cargando usuarios…</p>}

      {usuarios?.map((u) => (
        <div key={u.id} className="tarjeta">
          <div className="fila-sep">
            <div>
              <h3 style={{ marginBottom: 2 }}>
                {u.usuario}
                {u.id === uidActual && <span className="suave"> (tú)</span>}
              </h3>
              <div className="suave">{u.nombre}</div>
            </div>
            <div className="fila" style={{ justifyContent: 'flex-end' }}>
              <span className={`estado ${u.rol === 'admin' ? 'entregado' : 'registrado'}`}>{u.rol}</span>
              <span className={`estado ${u.activo ? 'activo' : 'anulado'}`}>
                {u.activo ? 'activo' : 'inactivo'}
              </span>
            </div>
          </div>
          <div className="fila" style={{ marginTop: '0.6rem' }}>
            <button type="button" className="boton secundario" onClick={() => void resetearClave(u)}>
              🔑 Nueva contraseña
            </button>
            {u.id !== uidActual && (
              <button
                type="button"
                className={`boton ${u.activo ? 'peligro' : 'secundario'}`}
                onClick={() => void alternarActivo(u)}
              >
                {u.activo ? 'Desactivar' : 'Reactivar'}
              </button>
            )}
          </div>
        </div>
      ))}
    </>
  );
}
