// Muestra una foto (Blob local si aún no se sube, servidor si ya está) y la
// abre a pantalla completa al tocarla.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { urlDeFoto } from '../lib/fotos';

export default function FotoImg({ fotoId, proyectoId }: { fotoId: string; proyectoId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [ampliada, setAmpliada] = useState(false);

  useEffect(() => {
    let objectUrl: string | null = null;
    let vivo = true;
    urlDeFoto(fotoId, proyectoId).then((u) => {
      if (!vivo || !u) return;
      if (u.startsWith('blob:')) objectUrl = u;
      setUrl(u);
    });
    return () => {
      vivo = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fotoId, proyectoId]);

  // Cerrar el visor con la tecla Escape.
  useEffect(() => {
    if (!ampliada) return;
    const onTecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAmpliada(false);
    };
    window.addEventListener('keydown', onTecla);
    return () => window.removeEventListener('keydown', onTecla);
  }, [ampliada]);

  if (!url) return <div style={{ aspectRatio: '1', background: '#e6eae4', borderRadius: 10 }} />;

  return (
    <>
      <img src={url} alt="Evidencia" loading="lazy" onClick={() => setAmpliada(true)} />
      {ampliada &&
        createPortal(
          <div className="visor" onClick={() => setAmpliada(false)}>
            <img src={url} alt="Evidencia ampliada" onClick={(e) => e.stopPropagation()} />
            <button className="cerrar" aria-label="Cerrar" onClick={() => setAmpliada(false)}>
              ✕
            </button>
          </div>,
          document.body
        )}
    </>
  );
}
