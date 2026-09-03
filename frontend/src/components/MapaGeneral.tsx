// Mapa de supervisión: todas las viviendas con ubicación vigente, coloreadas
// por estado. Mismo stack del mapa de captura (Leaflet + OSM, sin API de pago).
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import L from 'leaflet';

export interface PuntoMapa {
  proyectoId: string;
  latitud: number;
  longitud: number;
  titulo: string;
  subtitulo: string;
  estado: string;
  avancePct: number | null;
}

const COLOR_ESTADO: Record<string, string> = {
  registrado: '#64705f',
  en_ejecucion: '#2e8b57',
  entregado: '#2a6db3',
  anulado: '#c44a2e',
};

const iconoPunto = (color: string) =>
  L.divIcon({
    className: '',
    html: `<div style="
      width:20px;height:20px;border-radius:50% 50% 50% 0;
      background:${color};border:2.5px solid #fff;
      transform:rotate(-45deg);box-shadow:0 2px 5px rgba(0,0,0,.4);
    "></div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 20],
  });

export default function MapaGeneral({ puntos }: { puntos: PuntoMapa[] }) {
  const contRef = useRef<HTMLDivElement>(null);
  const mapaRef = useRef<L.Map | null>(null);
  const capaRef = useRef<L.LayerGroup | null>(null);
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    if (!contRef.current || mapaRef.current) return;
    // Centro por defecto (Colombia) mientras no haya puntos.
    const mapa = L.map(contRef.current).setView([4.6, -74.1], 6);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap',
    }).addTo(mapa);
    capaRef.current = L.layerGroup().addTo(mapa);
    mapaRef.current = mapa;
    return () => {
      mapa.remove();
      mapaRef.current = null;
      capaRef.current = null;
    };
  }, []);

  useEffect(() => {
    const mapa = mapaRef.current;
    const capa = capaRef.current;
    if (!mapa || !capa) return;
    capa.clearLayers();

    for (const p of puntos) {
      const color = COLOR_ESTADO[p.estado] ?? '#64705f';
      const marcador = L.marker([p.latitud, p.longitud], {
        icon: iconoPunto(color),
        title: p.titulo,
      });

      // Popup construido con DOM real para poder navegar con el router
      // (un <a href> recargaría toda la PWA).
      const cont = document.createElement('div');
      cont.style.minWidth = '170px';
      cont.innerHTML = `
        <strong>${escaparHtml(p.titulo)}</strong><br>
        <span style="color:#64705f">${escaparHtml(p.subtitulo)}</span><br>
        <span style="color:${color};font-weight:700">${escaparHtml(p.estado.replace('_', ' '))}</span>
        ${p.avancePct != null ? ` · ${p.avancePct}% avance` : ''}<br>`;
      const boton = document.createElement('button');
      boton.textContent = 'Ver vivienda ›';
      boton.style.cssText =
        'margin-top:6px;border:none;background:#1e5f3e;color:#fff;' +
        'border-radius:8px;padding:5px 10px;font-weight:700;cursor:pointer';
      boton.onclick = () => navigateRef.current(`/proyectos/${p.proyectoId}`);
      cont.appendChild(boton);

      marcador.bindPopup(cont);
      marcador.addTo(capa);
    }

    if (puntos.length) {
      mapa.fitBounds(
        L.latLngBounds(puntos.map((p) => [p.latitud, p.longitud] as [number, number])),
        { padding: [30, 30], maxZoom: 16 }
      );
    }
  }, [puntos]);

  return <div ref={contRef} className="mapa mapa-general" />;
}

function escaparHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
