'use client';

import { useEffect } from 'react';
import { CircleMarker, MapContainer, Polygon, Polyline, TileLayer, Tooltip, useMap, useMapEvents, LayersControl } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { GeoPolygon } from '@/lib/types';
import { CentrageCompte } from '@/components/map/centrage-compte';
import { YAOUNDE, ZOOM_DEFAUT } from '@/components/map/use-centre-carte';

export interface ZoneCarte {
  id: string;
  nom: string;
  couleur: string;
  contour: GeoPolygon;
  attribuee: boolean;
  etiquette?: string;
}

function Clics({ actif, onPoint }: { actif: boolean; onPoint: (p: [number, number]) => void }) {
  useMapEvents({
    click: (e) => {
      if (actif) onPoint([e.latlng.lat, e.latlng.lng]);
    },
  });
  return null;
}

function Cadrage({ zones }: { zones: ZoneCarte[] }) {
  const map = useMap();
  useEffect(() => {
    if (!zones.length) return;
    const b = L.latLngBounds([]);
    zones.forEach((z) => z.contour.coordinates[0]!.forEach(([lng, lat]) => b.extend([lat, lng])));
    if (b.isValid()) map.fitBounds(b, { padding: [30, 30], maxZoom: 15 });
    // Cadrage initial seulement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

export default function ZoneMap({
  zones,
  voisines = [],
  selection,
  onSelect,
  dessin,
  points,
  onPoint,
  hauteur = 560,
  reperes = [],
}: {
  zones: ZoneCarte[];
  /** Zones des autres communes : contour seul, ni sélection ni cadrage. */
  voisines?: { id: string; nom: string; contour: GeoPolygon; etiquette: string }[];
  selection?: string | null;
  onSelect?: (id: string) => void;
  dessin?: boolean;
  points?: [number, number][];
  onPoint?: (p: [number, number]) => void;
  hauteur?: number;
  /** Abonnés en petits repères, sans clic : en dessin, le toucher pose un sommet. */
  reperes?: { id: string; nom: string; lat: number; lng: number }[];
}) {
  return (
    <div style={{ height: hauteur }} className={`overflow-hidden rounded-xl border border-border ${dessin ? 'cursor-crosshair [&_.leaflet-container]:cursor-crosshair' : ''}`}>
      <MapContainer center={YAOUNDE} zoom={ZOOM_DEFAUT} style={{ height: '100%', width: '100%' }}>
        <LayersControl position="topright">
          <LayersControl.BaseLayer checked name="Plan">
            <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer name="Satellite">
            <TileLayer attribution="Tiles &copy; Esri" url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" />
          </LayersControl.BaseLayer>
        </LayersControl>
        <Cadrage zones={zones} />
        {/* Aucune zone encore : la commune de la Mairie plutôt que Yaoundé. */}
        <CentrageCompte vide={zones.length === 0 && !points?.length && reperes.length === 0} />
        <Clics actif={!!dessin} onPoint={(p) => onPoint?.(p)} />
        {/* Sans gestionnaire de clic : en dessin, le clic remonte à la carte et pose un sommet. */}
        {voisines.map((z) => (
          <Polygon
            key={`voisine-${z.id}`}
            positions={z.contour.coordinates[0]!.map(([lng, lat]) => [lat, lng] as [number, number])}
            pathOptions={{ color: '#5B6670', weight: 1.5, dashArray: '2 6', fillColor: '#5B6670', fillOpacity: 0.05 }}
          >
            <Tooltip sticky>
              <strong>{z.nom}</strong>
              <br />
              {z.etiquette}
            </Tooltip>
          </Polygon>
        ))}
        {zones.map((z) => {
          const sel = z.id === selection;
          return (
            <Polygon
              key={z.id + (sel ? '-sel' : '')}
              positions={z.contour.coordinates[0]!.map(([lng, lat]) => [lat, lng] as [number, number])}
              pathOptions={{
                color: z.attribuee ? z.couleur : '#8A96A3',
                weight: sel ? 4 : 2,
                dashArray: z.attribuee ? undefined : '6 6',
                fillColor: z.attribuee ? z.couleur : '#8A96A3',
                fillOpacity: sel ? 0.35 : z.attribuee ? 0.2 : 0.08,
              }}
              eventHandlers={{
                click: (e) => {
                  if (dessin) return;
                  L.DomEvent.stopPropagation(e);
                  onSelect?.(z.id);
                },
              }}
            >
              <Tooltip sticky>
                <strong>{z.nom}</strong>
                <br />
                {z.etiquette ?? (z.attribuee ? 'Attribuée' : 'Non attribuée')}
              </Tooltip>
            </Polygon>
          );
        })}
        {reperes.map((r) => (
          <CircleMarker
            key={`repere-${r.id}`}
            center={[r.lat, r.lng]}
            radius={4}
            interactive={false}
            pathOptions={{ color: '#fff', weight: 1.5, fillColor: '#0B1E3B', fillOpacity: 0.85 }}
          />
        ))}
        {dessin && points && points.length > 0 && (
          <>
            {points.length >= 3 ? (
              <Polygon positions={points} pathOptions={{ color: '#0B1E3B', weight: 3, fillColor: '#5DC36C', fillOpacity: 0.25 }} />
            ) : (
              <Polyline positions={points} pathOptions={{ color: '#0B1E3B', weight: 3 }} />
            )}
            {points.map((p, i) => (
              <CircleMarker key={i} center={p} radius={i === 0 ? 7 : 5} pathOptions={{ color: '#fff', weight: 2, fillColor: i === 0 ? '#30823A' : '#0B1E3B', fillOpacity: 1 }} />
            ))}
          </>
        )}
      </MapContainer>
    </div>
  );
}
