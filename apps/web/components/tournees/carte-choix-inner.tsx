'use client';

import { useEffect, useMemo } from 'react';
import { CircleMarker, MapContainer, Polygon, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { GeoPolygon } from '@/lib/types';
import type { ClientPlanif, LatLng } from '@/lib/tournees-carte';
import { CentrageCompte } from '@/components/map/centrage-compte';
import { YAOUNDE, ZOOM_DEFAUT } from '@/components/map/use-centre-carte';

const COULEURS: Record<string, string> = {
  ok: '#1F8A4C',
  relance: '#B86E00',
  stop: '#C8372D',
  neutre: '#5B6673',
};
const CHOISI = '#0B1E3B';

function Clics({ actif, onPoint }: { actif: boolean; onPoint: (p: LatLng) => void }) {
  useMapEvents({
    click: (e) => {
      if (actif) onPoint([e.latlng.lat, e.latlng.lng]);
    },
  });
  return null;
}

function Cadrage({ clients }: { clients: ClientPlanif[] }) {
  const map = useMap();
  useEffect(() => {
    const b = L.latLngBounds([]);
    clients.forEach((c) => b.extend([c.lat!, c.lng!]));
    if (b.isValid()) map.fitBounds(b, { padding: [28, 28], maxZoom: 16 });
    // Cadrage au chargement des clients seulement : le gérant garde ensuite la main.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clients.length]);
  return null;
}

/**
 * Carte du choix des clients : un repère par client actif (couleur = état du
 * paiement, foncé et plein = choisi). Toucher un repère le choisit ou le retire ;
 * en mode tracé, toucher la carte pose un sommet du secteur.
 * Rendu en canvas : des milliers de repères restent fluides sur téléphone.
 */
export default function CarteChoixInner({
  clients,
  choisis,
  zones,
  trace,
  dessin,
  onBasculer,
  onPoint,
  hauteur,
}: {
  clients: ClientPlanif[];
  choisis: ReadonlySet<string>;
  zones: { id: string; nom: string; contour: GeoPolygon; couleur: string }[];
  trace: LatLng[];
  dessin: boolean;
  onBasculer: (id: string) => void;
  onPoint: (p: LatLng) => void;
  hauteur: number;
}) {
  const places = useMemo(() => clients.filter((c) => c.lat != null && c.lng != null), [clients]);
  // Une tolérance de 8 px autour de chaque repère : on vise au doigt, pas à la souris.
  const rendu = useMemo(() => L.canvas({ tolerance: 8 }), []);

  return (
    <div
      style={{ height: hauteur }}
      className={`overflow-hidden rounded-xl border border-border ${dessin ? '[&_.leaflet-container]:cursor-crosshair' : ''}`}
    >
      <MapContainer center={YAOUNDE} zoom={ZOOM_DEFAUT} style={{ height: '100%', width: '100%' }} preferCanvas renderer={rendu}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Cadrage clients={places} />
        <CentrageCompte vide={places.length === 0} zoomMax={16} />
        <Clics actif={dessin} onPoint={onPoint} />
        {zones.map((z) => (
          <Polygon
            key={z.id}
            positions={z.contour.coordinates[0]!.map(([lng, lat]) => [lat, lng] as LatLng)}
            interactive={false}
            pathOptions={{ color: z.couleur, weight: 1.5, fillOpacity: 0.04, dashArray: '4 6' }}
          />
        ))}
        {trace.length > 0 &&
          (trace.length >= 3 ? (
            <Polygon positions={trace} interactive={false} pathOptions={{ color: CHOISI, weight: 2.5, fillColor: '#5DC36C', fillOpacity: 0.18 }} />
          ) : (
            <Polyline positions={trace} interactive={false} pathOptions={{ color: CHOISI, weight: 2.5 }} />
          ))}
        {dessin &&
          trace.map((p, i) => (
            <CircleMarker key={`s${i}`} center={p} radius={i === 0 ? 7 : 5} interactive={false} pathOptions={{ color: '#fff', weight: 2, fillColor: i === 0 ? '#30823A' : CHOISI, fillOpacity: 1 }} />
          ))}
        {places.map((c) => {
          const pris = choisis.has(c.id);
          const couleur = COULEURS[c.ton] ?? COULEURS.neutre!;
          return (
            <CircleMarker
              key={c.id}
              center={[c.lat!, c.lng!]}
              radius={pris ? 8 : 7}
              pathOptions={{ color: pris ? '#fff' : couleur, weight: pris ? 2.5 : 2, fillColor: pris ? CHOISI : '#fff', fillOpacity: pris ? 1 : 0.9 }}
              eventHandlers={{
                click: (e) => {
                  L.DomEvent.stopPropagation(e);
                  // En tracé, un repère touché devient un sommet du secteur.
                  if (dessin) onPoint([e.latlng.lat, e.latlng.lng]);
                  else onBasculer(c.id);
                },
              }}
            >
              <Tooltip direction="top" offset={[0, -6]}>
                {c.nom}
                {c.quartier ? ` · ${c.quartier}` : ''}
                {pris ? ' · choisi' : ''}
              </Tooltip>
            </CircleMarker>
          );
        })}
      </MapContainer>
    </div>
  );
}
