import Link from 'next/link';
import { Inbox, Route } from 'lucide-react';
import { cn } from '@myklintown/ui';
import { PrecoShell } from '@/components/precollecteur/shell';
import { PageHeader, Section } from '@/components/ui/blocks';
import { CartePoints, type PointCarte, type Ton } from '@/components/map/carte-points';
import { ZoneEditor, type ZoneEdit, type ZoneVoisine } from '@/components/mairie/zone-editor';
import { requireEntreprise } from '@/lib/precollecteur/context';
import { rows, rpc, toutesLesLignes, type Supa } from '@/lib/server';
import { fcfa, heureFr, statutAbonnement, telLisible } from '@/lib/format';
import { libelleTarif } from '@/lib/devis';
import { RafraichissementAuto } from '@/components/ui/rafraichissement-auto';
import type { ClientStatut, GeoPolygon, Zone } from '@/lib/types';

export const metadata = { title: 'Carte & zones' };

const ONGLETS = [
  { cle: 'clients', label: 'Clients' },
  { cle: 'zones', label: 'Mes zones' },
] as const;

/**
 * Un seul menu pour la carte (retour de l'équipe du 29/11/2026 : « Carte » et
 * « Mes zones » faisaient doublon) :
 *   • Clients : chaque abonné, couleur = état du paiement (retours R7 et Pie),
 *     les équipes en tournée en direct ;
 *   • Mes zones : le gérant trace ses secteurs (décision du 26/11/2026 : sans
 *     les Mairies), ses abonnés en repères pour tracer autour d'eux.
 * L'ancienne adresse /precollecteur/zones mène ici (next.config.mjs).
 */
export default async function CartePage({ searchParams }: { searchParams: Promise<{ vue?: string }> }) {
  const { vue } = await searchParams;
  const onglet = vue === 'zones' ? 'zones' : 'clients';
  const { supabase, entreprise } = await requireEntreprise();

  return (
    <PrecoShell path="/precollecteur/carte">
      {onglet === 'zones' ? <VueZones supabase={supabase} entrepriseId={entreprise.id} /> : <VueClients supabase={supabase} entrepriseId={entreprise.id} />}
    </PrecoShell>
  );
}

function Onglets({ actif }: { actif: 'clients' | 'zones' }) {
  return (
    <nav className="-mx-4 mb-5 flex gap-1 overflow-x-auto border-b border-border px-4 lg:mx-0 lg:px-0" aria-label="Onglets de la carte">
      {ONGLETS.map((o) => (
        <Link
          key={o.cle}
          href={o.cle === 'zones' ? '/precollecteur/carte?vue=zones' : '/precollecteur/carte'}
          aria-current={actif === o.cle ? 'page' : undefined}
          className={cn(
            '-mb-px shrink-0 border-b-2 px-3 py-2.5 text-body-sm font-semibold',
            actif === o.cle ? 'border-brand-green text-brand-ink' : 'border-transparent text-muted-foreground hover:text-brand-ink',
          )}
        >
          {o.label}
        </Link>
      ))}
    </nav>
  );
}

/** Clients actifs, suspendus ou en demande : tout sauf les résiliés. */
function lireClients(supabase: Supa, entrepriseId: string) {
  return toutesLesLignes((de, a) =>
    supabase
      .from('v_clients_statut')
      .select('id, nom, quartier, telephone, lat, lng, statut, statut_abonnement, plan_prix, plan_duree_mois, montant_impaye, zone_id')
      .eq('entreprise_id', entrepriseId)
      .neq('statut', 'resilie')
      .order('id')
      .range(de, a),
  );
}

async function VueClients({ supabase, entrepriseId }: { supabase: Supa; entrepriseId: string }) {
  const [cl, za, dem, live] = await Promise.all([
    lireClients(supabase, entrepriseId),
    supabase.from('zone_affectations').select('zones(*)').eq('entreprise_id', entrepriseId),
    rpc(supabase, 'demandes_devis_ouvertes'),
    rpc(supabase, 'positions_en_direct'),
  ]);
  const clients = rows<ClientStatut>(cl.data);
  const zones = rows<{ zones: Zone | null }>(za.data).map((a) => a.zones).filter((z): z is Zone => !!z);
  // Les demandes de devis n'y figurent pas : leur adresse reste masquée tant que
  // l'abonné n'a pas accepté un devis.
  const demandes = rows<{ mon_devis_statut: string | null }>(dem.data).filter((d) => d.mon_devis_statut !== 'propose');

  const points: PointCarte[] = clients
    .filter((c) => c.lat != null && c.lng != null)
    .map((c) => {
      const s = statutAbonnement(c.statut_abonnement);
      return {
        id: c.id,
        lat: c.lat!,
        lng: c.lng!,
        ton: s.terrain as Ton,
        picto: 'maison',
        titre: c.nom,
        lignes: [s.label + (Number(c.montant_impaye) > 0 ? ` · ${fcfa(c.montant_impaye)} dus` : ''), [c.quartier, c.plan_prix != null && libelleTarif(c.plan_prix, c.plan_duree_mois)].filter(Boolean).join(' · '), telLisible(c.telephone)],
        lien: { href: `/precollecteur/clients/${c.id}`, label: 'Fiche' },
      };
    });

  // Tricycles en tournée : dernière position envoyée par l'appli de l'équipe.
  const enDirect = rows<{ tournee_id: string; lat: number; lng: number; vu_at: string; tricycle_nom: string | null; zone_nom: string | null; equipe: string | null }>(live.data);
  for (const d of enDirect) {
    points.push({
      id: `direct-${d.tournee_id}`,
      lat: d.lat,
      lng: d.lng,
      ton: 'direct',
      picto: 'tricycle',
      titre: d.tricycle_nom ?? 'Équipe en tournée',
      lignes: [d.equipe ?? '', `Vu à ${heureFr(d.vu_at)}${d.zone_nom ? ` · ${d.zone_nom}` : ''}`],
      lien: { href: `/precollecteur/tournees/${d.tournee_id}`, label: 'Tournée' },
    });
  }

  return (
    <>
      {enDirect.length > 0 && <RafraichissementAuto secondes={30} />}
      <PageHeader
        titre="Carte des clients"
        sousTitre="Chaque repère est un abonné ; sa couleur dit où en est le paiement. Touchez un repère pour la fiche ou l’itinéraire."
        actions={
          <>
            <Link href="/precollecteur/tournees" className="btn-outline">
              <Route size={16} /> Tournées
            </Link>
            {demandes.length > 0 && (
              <Link href="/precollecteur/demandes" className="btn-secondary">
                <Inbox size={16} /> {demandes.length} demande{demandes.length > 1 ? 's' : ''} de devis
              </Link>
            )}
          </>
        }
      />
      <Onglets actif="clients" />
      <Section>
        <CartePoints
          points={points}
          zones={zones.map((z) => ({ id: z.id, nom: z.nom, contour: z.contour, couleur: z.couleur }))}
          legende={[
            { ton: 'ok', label: 'À jour' },
            { ton: 'relance', label: 'À relancer' },
            { ton: 'stop', label: 'Impayé / expiré' },
            { ton: 'neutre', label: 'Autre' },
            { ton: 'direct', label: 'Équipes en tournée' },
          ]}
          hauteur={560}
          sansPosition={clients.filter((c) => c.lat == null || c.lng == null).length}
        />
      </Section>
      <p className="mt-3 text-small text-muted-foreground">
        Équipes en tournée : position envoyée toutes les 30 s par le téléphone d’un équipier, tant que l’espace employé
        est ouvert. La carte se met à jour toute seule. Pour planifier une tournée sur une partie de vos clients :
        Tournées, puis « Sur la carte ».
      </p>
    </>
  );
}

interface ZoneLigne {
  id: string;
  nom: string;
  couleur: string;
  commune_id: string | null;
  contour: GeoPolygon;
  entreprise_id: string | null;
}

/**
 * Le précollecteur trace lui-même ses zones (décision du 26/11/2026 :
 * MyKlinTown fonctionne sans les Mairies). Les zones des autres restent
 * visibles, sans leur nom, pour voir les chevauchements ; elles ne bloquent rien.
 */
async function VueZones({ supabase, entrepriseId }: { supabase: Supa; entrepriseId: string }) {
  const [zo, af, ec, cl] = await Promise.all([
    supabase.from('zones').select('id, nom, couleur, commune_id, contour, entreprise_id').order('nom'),
    supabase.from('zone_affectations').select('zone_id').eq('entreprise_id', entrepriseId),
    supabase.from('entreprise_communes').select('communes(id, nom)').eq('entreprise_id', entrepriseId),
    lireClients(supabase, entrepriseId),
  ]);

  const clients = rows<Pick<ClientStatut, 'id' | 'nom' | 'lat' | 'lng' | 'zone_id'>>(cl.data);
  const parZone = new Map<string, number>();
  for (const c of clients) {
    if (c.zone_id) parZone.set(c.zone_id, (parZone.get(c.zone_id) ?? 0) + 1);
  }
  const confiees = new Set(rows<{ zone_id: string }>(af.data).map((a) => a.zone_id));
  const communes = rows<{ communes: { id: string; nom: string } | null }>(ec.data)
    .map((x) => x.communes)
    .filter((c): c is { id: string; nom: string } => !!c)
    .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));

  const toutes = rows<ZoneLigne>(zo.data);
  const miennes: ZoneEdit[] = toutes
    .filter((z) => z.entreprise_id === entrepriseId)
    .map((z) => ({ id: z.id, nom: z.nom, couleur: z.couleur, commune_id: z.commune_id, contour: z.contour, entreprises: [], nb_clients: parZone.get(z.id) ?? 0 }));
  const voisines: ZoneVoisine[] = toutes
    .filter((z) => z.entreprise_id !== entrepriseId)
    .map((z) =>
      confiees.has(z.id)
        ? { id: z.id, nom: z.nom, contour: z.contour, commune: null, etiquette: `Confiée par MyKlinTown · ${parZone.get(z.id) ?? 0} abonné(s)` }
        : { id: z.id, nom: 'Autre zone', contour: z.contour, commune: null, etiquette: 'Zone d’un autre précollecteur' },
    );
  const reperes = clients.filter((c) => c.lat != null && c.lng != null).map((c) => ({ id: c.id, nom: c.nom, lat: c.lat!, lng: c.lng! }));

  return (
    <>
      <PageHeader
        titre="Mes zones"
        sousTitre="Tracez les secteurs que vous desservez. Vos abonnés y sont rangés d’office d’après leur position, et une tournée peut porter sur une zone."
      />
      <Onglets actif="zones" />
      <ZoneEditor espace="precollecteur" zones={miennes} voisines={voisines} entreprises={[]} communes={communes} reperes={reperes} />
    </>
  );
}
