/**
 * Planifier une tournée sur la carte (migration 20261130000032) : logique pure,
 * sans navigateur ni base, partagée par le formulaire, l'action et les tests.
 *
 * Les clients choisis deviennent les passages « prévus » de la tournée. Le
 * secteur tracé et les quartiers ne servent qu'à décrire la tournée : ils ne
 * rangent aucun abonné (ce ne sont pas des zones).
 */
import { contourDepuisPoints } from './metier';
import type { GeoPolygon } from './types';

/** Point de la carte : [latitude, longitude] (ordre de Leaflet). */
export type LatLng = [number, number];

export type Perimetre = 'tous' | 'zone' | 'choix';

/** Client actif tel que la carte de planification le reçoit. */
export interface ClientPlanif {
  id: string;
  nom: string;
  quartier: string | null;
  lat: number | null;
  lng: number | null;
  /** Ton de son abonnement (couleur du repère) : ok, relance, stop, neutre. */
  ton: string;
}

/** Bornes reprises de la migration (`planifier_tournee`, `tournees_perimetre_valide`). */
export const MAX_CLIENTS_TOURNEE = 20000;
export const MAX_QUARTIERS = 50;
export const MAX_POINTS_TRACE = 500;
/** Surface minimale d'un contour pour la base (`contour_zone_valide`), en m². */
const AIRE_MIN_M2 = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// -----------------------------------------------------------------------------
// Géométrie
// -----------------------------------------------------------------------------

/**
 * Le point est-il dans le polygone (tracé ouvert ou fermé) ? Lancer de rayon,
 * en degrés : à l'échelle d'un quartier, l'écart avec la sphère est nul.
 */
export function dansPolygone([lat, lng]: LatLng, trace: LatLng[]): boolean {
  if (trace.length < 3) return false;
  let dedans = false;
  for (let i = 0, j = trace.length - 1; i < trace.length; j = i++) {
    const [yi, xi] = trace[i]!;
    const [yj, xj] = trace[j]!;
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) dedans = !dedans;
  }
  return dedans;
}

/** Surface approchée d'un tracé, en m² (projection locale, suffisante pour un secteur). */
export function aireM2(trace: LatLng[]): number {
  if (trace.length < 3) return 0;
  const lat0 = (trace.reduce((s, [la]) => s + la, 0) / trace.length) * (Math.PI / 180);
  const kx = 111320 * Math.cos(lat0);
  const ky = 110540;
  let a = 0;
  for (let i = 0, j = trace.length - 1; i < trace.length; j = i++) {
    const [yi, xi] = trace[i]!;
    const [yj, xj] = trace[j]!;
    a += xj * kx * (yi * ky) - xi * kx * (yj * ky);
  }
  return Math.abs(a / 2);
}

/**
 * Tracé de la carte → contour GeoJSON fermé ([lng, lat]), ou null s'il ne peut
 * pas être gardé (moins de trois points, trop de points, secteur minuscule :
 * la base le refuserait, et il ne fait que décrire la tournée).
 */
export function contourDuTrace(trace: LatLng[]): GeoPolygon | null {
  const pts = trace.filter(([la, lo]) => Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180);
  if (pts.length > MAX_POINTS_TRACE || aireM2(pts) < AIRE_MIN_M2) return null;
  return contourDepuisPoints(pts);
}

/** Contour GeoJSON → tracé de la carte ([lat, lng], sans le point de fermeture). */
export function traceDuContour(contour: GeoPolygon | null | undefined): LatLng[] {
  const anneau = contour?.coordinates?.[0];
  if (!Array.isArray(anneau) || anneau.length < 4) return [];
  return anneau.slice(0, -1).map(([lng, lat]) => [lat, lng] as LatLng);
}


/** Clients (avec position) dans le tracé. */
export function clientsDansTrace(clients: ClientPlanif[], trace: LatLng[]): string[] {
  return clients.filter((c) => c.lat != null && c.lng != null && dansPolygone([c.lat, c.lng], trace)).map((c) => c.id);
}

// -----------------------------------------------------------------------------
// Quartiers
// -----------------------------------------------------------------------------

/** Clé d'un quartier : « Mvog-Ada », « mvog ada » et « MVOG-ADA » sont le même. */
export function cleQuartier(q: string | null | undefined): string {
  return (q ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface QuartierPlanif {
  cle: string;
  /** L'écriture la plus fréquente parmi les fiches. */
  libelle: string;
  ids: string[];
  /** Fiches sans position : comptées dans le quartier, absentes de la carte. */
  sansPosition: number;
}

/** Quartiers déclarés sur les fiches, par ordre alphabétique (fiches sans quartier : sur la carte seulement). */
export function regrouperQuartiers(clients: ClientPlanif[]): QuartierPlanif[] {
  type Groupe = { ids: string[]; sansPosition: number; ecritures: Map<string, number> };
  const groupes = new Map<string, Groupe>();
  for (const c of clients) {
    const cle = cleQuartier(c.quartier);
    if (!cle) continue;
    const g: Groupe = groupes.get(cle) ?? { ids: [], sansPosition: 0, ecritures: new Map<string, number>() };
    g.ids.push(c.id);
    if (c.lat == null || c.lng == null) g.sansPosition++;
    const e = c.quartier!.trim().replace(/\s+/g, ' ');
    g.ecritures.set(e, (g.ecritures.get(e) ?? 0) + 1);
    groupes.set(cle, g);
  }
  return [...groupes.entries()]
    .map(([cle, g]) => ({
      cle,
      libelle: [...g.ecritures.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'))[0]![0],
      ids: g.ids,
      sansPosition: g.sansPosition,
    }))
    .sort((a, b) => a.libelle.localeCompare(b.libelle, 'fr'));
}

/** Quartiers entièrement choisis (pour décrire la tournée). */
export function quartiersEntiers(quartiers: QuartierPlanif[], choisis: ReadonlySet<string>): string[] {
  return quartiers.filter((q) => q.ids.length > 0 && q.ids.every((id) => choisis.has(id))).map((q) => q.libelle);
}

// -----------------------------------------------------------------------------
// Formulaire → appel de `planifier_tournee`
// -----------------------------------------------------------------------------

export interface ChoixTournee {
  perimetre: Perimetre;
  zoneId: string | null;
  clients: string[];
  quartiers: string[];
  contour: GeoPolygon | null;
}

/**
 * Lit le choix des clients dans le formulaire. Tout ce qui vient du navigateur
 * est repris : identifiants valides et sans doublon, quartiers bornés, tracé
 * relu (un tracé illisible est simplement oublié : il ne fait que décrire).
 * La base refait ses propres contrôles (clients de l'entreprise, actifs).
 */
export function lireChoix(fd: FormData): ChoixTournee | { erreur: string } {
  const brut = String(fd.get('perimetre') ?? '');
  const zone = String(fd.get('zone_id') ?? '').trim();
  // Formulaire d'avant (un seul menu « Zone ») : une zone choisie suffit.
  const perimetre: Perimetre = brut === 'choix' ? 'choix' : brut === 'zone' || (!brut && zone) ? 'zone' : 'tous';

  if (perimetre === 'zone') {
    if (!UUID.test(zone)) return { erreur: 'Choisissez la zone de la tournée.' };
    return { perimetre, zoneId: zone, clients: [], quartiers: [], contour: null };
  }
  if (perimetre === 'tous') return { perimetre, zoneId: null, clients: [], quartiers: [], contour: null };

  const clients = [...new Set(fd.getAll('clients').map((x) => String(x).trim()).filter((x) => UUID.test(x)))];
  if (clients.length === 0) return { erreur: 'Choisissez au moins un client sur la carte (tracé, quartier ou repère).' };
  if (clients.length > MAX_CLIENTS_TOURNEE) return { erreur: `Trop de clients d’un coup : ${MAX_CLIENTS_TOURNEE.toLocaleString('fr-FR')} au plus par tournée.` };

  const vus = new Set<string>();
  const quartiers: string[] = [];
  for (const q of fd.getAll('quartiers').map((x) => String(x).trim().replace(/\s+/g, ' ').slice(0, 80))) {
    const cle = cleQuartier(q);
    if (!cle || vus.has(cle) || quartiers.length >= MAX_QUARTIERS) continue;
    vus.add(cle);
    quartiers.push(q);
  }
  return { perimetre, zoneId: null, clients, quartiers, contour: contourDuTrace(lireTrace(String(fd.get('contour') ?? ''))) };
}

/** Tracé envoyé par le formulaire (JSON de [lat, lng]) ; vide s'il est illisible. */
export function lireTrace(json: string): LatLng[] {
  if (!json || json.length > 40000) return [];
  try {
    const v: unknown = JSON.parse(json);
    if (!Array.isArray(v)) return [];
    return v
      .filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === 'number' && Number.isFinite(x)))
      .slice(0, MAX_POINTS_TRACE + 1);
  } catch {
    return [];
  }
}

// -----------------------------------------------------------------------------
// Libellés
// -----------------------------------------------------------------------------

/** Comment les clients de la tournée ont été choisis, en une ligne (historique, page de la tournée). */
export function libellePerimetre(t: { perimetre?: string | null; zone_id?: string | null; quartiers?: string[] | null }, nomZone?: string | null): string {
  if (t.zone_id) return nomZone || 'Zone';
  if (t.perimetre === 'zone') return 'Zone supprimée';
  if (t.perimetre === 'choix') {
    const q = (t.quartiers ?? []).filter(Boolean);
    if (q.length === 0) return 'Choix sur la carte';
    const montres = q.slice(0, 3).join(', ');
    return `${q.length > 1 ? 'Quartiers' : 'Quartier'} ${montres}${q.length > 3 ? ` +${q.length - 3}` : ''}`;
  }
  return 'Tous clients';
}
