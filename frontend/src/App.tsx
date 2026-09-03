import { useEffect, useState } from 'react';
import { Routes, Route, Link } from 'react-router-dom';
import SyncBadge from './components/SyncBadge';
import LoginPage from './components/LoginPage';
import ContratosPage from './pages/ContratosPage';
import ContratoPage from './pages/ContratoPage';
import ProyectoPage from './pages/ProyectoPage';
import UsuariosPage from './pages/UsuariosPage';
import SupervisionPage from './pages/SupervisionPage';
import MapasPage from './pages/MapasPage';
import { getSesion, cerrarSesion, type Sesion } from './lib/auth';
import { onSyncEstado, sincronizar } from './lib/sync';

export default function App() {
  const [sesion, setSesion] = useState<Sesion | null>(getSesion());
  const [vencida, setVencida] = useState(false);

  useEffect(
    () =>
      onSyncEstado((estado) => {
        if (estado === 'sesion_vencida') setVencida(true);
      }),
    []
  );

  function salir() {
    if (!confirm('¿Cerrar sesión? Los datos ya sincronizados quedan en el servidor.')) return;
    cerrarSesion();
    setSesion(null);
  }

  if (!sesion) {
    return (
      <LoginPage
        onLogin={(s) => {
          setSesion(s);
          void sincronizar();
        }}
      />
    );
  }

  return (
    <>
      <header className="barra">
        <Link to="/">🏠 Vivienda</Link>
        <span className="titulo" />
        <SyncBadge />
        <Link to="/mapas" className="chip-sync" title="Mapas sin conexión">
          🗺️
        </Link>
        {sesion.rol === 'admin' && (
          <>
            <Link to="/supervision" className="chip-sync" title="Panel de supervisión">
              📊
            </Link>
            <Link to="/usuarios" className="chip-sync" title="Gestión de usuarios">
              👥
            </Link>
          </>
        )}
        <button className="chip-sync" onClick={salir} title={`${sesion.nombre} — cerrar sesión`}>
          ⎋ {sesion.usuario}
        </button>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<ContratosPage />} />
          <Route path="/contratos/:contratoId" element={<ContratoPage />} />
          <Route path="/proyectos/:proyectoId" element={<ProyectoPage />} />
          <Route path="/usuarios" element={<UsuariosPage />} />
          <Route path="/supervision" element={<SupervisionPage />} />
          <Route path="/mapas" element={<MapasPage />} />
        </Routes>
      </main>
      {vencida && (
        <LoginPage
          superpuesta
          onLogin={(s) => {
            setSesion(s);
            setVencida(false);
            void sincronizar();
          }}
          onSeguirOffline={() => setVencida(false)}
        />
      )}
    </>
  );
}
