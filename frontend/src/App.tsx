import { Routes, Route, Link } from 'react-router-dom';
import SyncBadge from './components/SyncBadge';
import ContratosPage from './pages/ContratosPage';
import ContratoPage from './pages/ContratoPage';
import ProyectoPage from './pages/ProyectoPage';

export default function App() {
  return (
    <>
      <header className="barra">
        <Link to="/">🏠 Vivienda</Link>
        <span className="titulo" />
        <SyncBadge />
      </header>
      <main>
        <Routes>
          <Route path="/" element={<ContratosPage />} />
          <Route path="/contratos/:contratoId" element={<ContratoPage />} />
          <Route path="/proyectos/:proyectoId" element={<ProyectoPage />} />
        </Routes>
      </main>
    </>
  );
}
