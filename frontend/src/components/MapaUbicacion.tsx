// Mapa Leaflet + OpenStreetMap (sin API de pago). Marcador arrastrable para
// ajuste manual; los tiles de zonas visitadas quedan cacheados por el SW.
import { useEffect, useRef } from 'react';
import L from 'leaflet';

// divIcon en CSS puro: evita los problemas de rutas de los PNG de Leaflet con bundlers.
const icono = L.divIcon({
  className: '',
  html: `<div style="
    width:26px;height:26px;border-radius:50% 50% 50% 0;
    background:#1e5f3e;border:3px solid #fff;
    transform:rotate(-45deg);box-shadow:0 2px 6px rgba(0,0,0,.4);
  "></div>`,
  iconSize: [26, 26],
  iconAnchor: [13, 26],
});

interface Props {
  latitud: number;
  longitud: number;
  precision_m?: number | null;
  onAjuste: (lat: number, lng: number) => void;
}

export default function MapaUbicacion({ latitud, longitud, precision_m, onAjuste }: Props) {
  const contRef = useRef<HTMLDivElement>(null);
  const mapaRef = useRef<L.Map | null>(null);
  const marcadorRef = useRef<L.Marker | null>(null);
  const circuloRef = useRef<L.Circle | null>(null);
  const onAjusteRef = useRef(onAjuste);
  onAjusteRef.current = onAjuste;

  useEffect(() => {
    if (!contRef.current || mapaRef.current) return;
    const mapa = L.map(contRef.current).setView([latitud, longitud], 17);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap',
    }).addTo(mapa);

    const marcador = L.marker([latitud, longitud], { draggable: true, icon: icono }).addTo(mapa);
    marcador.on('dragend', () => {
      const p = marcador.getLatLng();
      onAjusteRef.current(p.lat, p.lng);
    });

    mapaRef.current = mapa;
    marcadorRef.current = marcador;
    return () => {
      mapa.remove();
      mapaRef.current = null;
      marcadorRef.current = null;
      circuloRef.current = null;
    };
  }, []);

  // Reaccionar a nuevas capturas GPS sin recrear el mapa.
  useEffect(() => {
    const mapa = mapaRef.current;
    const marcador = marcadorRef.current;
    if (!mapa || !marcador) return;
    marcador.setLatLng([latitud, longitud]);
    mapa.setView([latitud, longitud], mapa.getZoom());
    circuloRef.current?.remove();
    circuloRef.current = null;
    if (precision_m && precision_m > 5) {
      circuloRef.current = L.circle([latitud, longitud], {
        radius: precision_m,
        color: '#1e5f3e',
        fillOpacity: 0.08,
        weight: 1,
      }).addTo(mapa);
    }
  }, [latitud, longitud, precision_m]);

  return <div ref={contRef} className="mapa" />;
}
