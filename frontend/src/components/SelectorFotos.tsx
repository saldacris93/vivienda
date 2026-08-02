// Selector de fotos para campo: el botón principal abre la CÁMARA directamente
// en Android/iPhone (atributo capture); la galería queda como opción secundaria.
// En escritorio ambos abren el explorador de archivos.
import { useRef } from 'react';

interface Props {
  onArchivos: (archivos: File[]) => void;
  deshabilitado?: boolean;
  etiquetaCamara?: string;
}

export default function SelectorFotos({ onArchivos, deshabilitado, etiquetaCamara }: Props) {
  const camaraRef = useRef<HTMLInputElement>(null);
  const galeriaRef = useRef<HTMLInputElement>(null);

  function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const archivos = Array.from(e.target.files ?? []).filter((a) => a.size > 0);
    // Limpiar el input para poder volver a abrir la cámara y seguir tomando.
    e.target.value = '';
    if (archivos.length) onArchivos(archivos);
  }

  return (
    <div className="fila selector-fotos">
      {/* capture="environment" fuerza la cámara trasera en móviles */}
      <input ref={camaraRef} type="file" accept="image/*" capture="environment" hidden onChange={onChange} />
      <input ref={galeriaRef} type="file" accept="image/*" multiple hidden onChange={onChange} />
      <button
        type="button"
        className="boton"
        disabled={deshabilitado}
        onClick={() => camaraRef.current?.click()}
      >
        📷 {etiquetaCamara ?? 'Tomar foto'}
      </button>
      <button
        type="button"
        className="boton secundario"
        disabled={deshabilitado}
        onClick={() => galeriaRef.current?.click()}
      >
        🖼️ Galería
      </button>
    </div>
  );
}
