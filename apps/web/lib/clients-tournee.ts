import type { Passage } from '@/components/precollecteur/tournee-runner';
import { parametre, rows, rpc, type Supa } from '@/lib/server';
import type { Semaine } from '@/lib/semaine';

const COLONNES = 'id, nom, code, quartier, adresse, statut_abonnement, lat, lng, montant_impaye, telephone';
// Migration 20261019000013 : consigne de terrain et ce qu'il faut pour son motif.
// Et la fréquence convenue (migration 20261110000018), pour le compte de la semaine.
const COLONNES_0013 = `${COLONNES}, consigne_terrain, couverture_fin, fin_grace, plus_ancienne_echeance, montant_a_valider, passages_semaine`;

/**
 * Fiches des ménages d'une tournée (précollecteur et employé), avec la consigne
 * de terrain. Avant la migration 20261019000013, la vue n'a pas ces colonnes :
 * on relit sans elles, pour qu'un déploiement fait avant la migration ne casse
 * jamais la tournée.
 */
export async function clientsDeTournee(supabase: Supa, ids: string[]): Promise<Passage['client'][]> {
  if (!ids.length) return [];
  // Par lots de 100 : tous les identifiants d'une grande tournée dans une seule
  // adresse dépassaient la longueur admise (revue du 09/11/2026).
  const lots: string[][] = [];
  for (let i = 0; i < ids.length; i += LOT) lots.push(ids.slice(i, i + LOT));
  const lire = (colonnes: string) => Promise.all(lots.map((lot) => supabase.from('v_clients_statut').select(colonnes).in('id', lot)));
  let r = await lire(COLONNES_0013);
  const erreur = r.find((x) => x.error)?.error;
  if (erreur && /42703|consigne_terrain|fin_grace/.test(`${erreur.code ?? ''} ${erreur.message}`)) r = await lire(COLONNES);
  return r.flatMap((x) => rows<Passage['client']>(x.data));
}

const LOT = 100;

/** Blocage au passage activé par l'administrateur (`terrain_blocage_actif`, éteint par défaut). */
export async function blocageAuPassage(supabase: Supa): Promise<boolean> {
  return (await parametre(supabase, 'terrain_blocage_actif', 0)) === 1;
}

/**
 * Passages faits dans la semaine, abonné par abonné (migration 20261130000034).
 * L'agent ne lit que les passages des tournées de son équipe : la base compte
 * pour lui ceux des autres équipes, sans lui en montrer le détail. `sauf` : la
 * tournée affichée, dont la page compte elle-même les passages (elle les voit
 * changer, même hors ligne). Un abonné absent du résultat n'a aucun passage.
 * `null` si la base ne connaît pas encore la fonction : rien ne s'affiche
 * plutôt qu'un compte faux.
 */
export async function passagesFaitsSemaine(
  supabase: Supa,
  ids: string[],
  semaine: Semaine,
  sauf?: string,
): Promise<Map<string, number> | null> {
  const faits = new Map<string, number>();
  if (!ids.length) return faits;
  const lots: string[][] = [];
  for (let i = 0; i < ids.length; i += LOT_SEMAINE) lots.push(ids.slice(i, i + LOT_SEMAINE));
  const r = await Promise.all(
    lots.map((lot) => rpc(supabase, 'passages_faits_semaine', { p_clients: lot, p_lundi: semaine.lundi, p_sauf_tournee: sauf ?? null })),
  );
  if (r.some((x) => x.error)) return null;
  for (const x of r) for (const l of rows<{ client_id: string; faits: number }>(x.data)) faits.set(l.client_id, Number(l.faits));
  return faits;
}

// 500 abonnés par appel : au plus 500 lignes en retour, sous la limite de 1 000 de l'API.
const LOT_SEMAINE = 500;
