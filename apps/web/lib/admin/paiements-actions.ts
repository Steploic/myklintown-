'use server';

import { revalidatePath } from 'next/cache';
import { getSupabase, row, rpc, utilisateurCourant } from '@/lib/server';
import {
  actualiserVirement,
  lancerRemboursement,
  lancerReversement,
  noterVirementManuel,
  trancherVirement,
  type ResultatVirement,
} from '@/lib/paiement/virements';
import { STATUTS_VIREMENT } from '@/lib/paiement/regles';
import type { ActionState } from '@/lib/types';
import { fcfa, messageLisible } from '@/lib/format';

/**
 * Sorties d'argent, pour l'équipe MyKlinTown (« Paiements » de
 * l'administration). Chaque action vérifie d'abord, avec la session, que le
 * compte est administrateur ; le serveur fait ensuite sortir l'argent avec la
 * clé service (les fonctions d'argent ne sont ouvertes qu'à elle).
 */

const PAGE = '/dashboard/paiements';

async function administrateur(): Promise<string | null> {
  const supabase = await getSupabase();
  const user = await utilisateurCourant(supabase);
  if (!user) return null;
  const { data } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
  return row<{ role: string }>(data)?.role === 'admin' ? user.id : null;
}

const REFUS = { error: 'Réservé aux administrateurs MyKlinTown.' };

function bilan(r: ResultatVirement, quoi: 'reversement' | 'remboursement'): ActionState {
  revalidatePath(PAGE);
  revalidatePath('/precollecteur/paiement-en-ligne');
  if (r.rien) {
    return { error: quoi === 'reversement' ? 'Rien à reverser : aucun paiement confirmé depuis plus du délai, ou moins que le minimum.' : 'Rien à rembourser.' };
  }
  if (r.error) return { error: r.error };
  const montant = r.montant ? fcfa(r.montant) : '';
  switch (r.statut) {
    case 'reussi':
      return { ok: `${quoi === 'reversement' ? 'Reversement' : 'Remboursement'} de ${montant} reçu.` };
    case 'envoye':
    case 'prepare':
      return { ok: `${quoi === 'reversement' ? 'Reversement' : 'Remboursement'} de ${montant} envoyé : Notch Pay confirmera sous peu.` };
    case 'a_verifier':
      return { error: `Issue inconnue pour ${montant} : vérifiez dans le tableau de bord Notch Pay, puis tranchez ci-dessous. Rien ne sera renvoyé automatiquement.` };
    default:
      return { error: r.message ?? `Virement ${STATUTS_VIREMENT[r.statut ?? 'echoue'].label.toLowerCase()}.` };
  }
}

/** Valider (après avoir appelé le gérant) ou refuser un numéro de reversement. */
export async function statuerCompteReversementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const supabase = await getSupabase();
  const decision = String(fd.get('decision') ?? '');
  const { error } = await rpc(supabase, 'statuer_compte_reversement', {
    p_entreprise: String(fd.get('entreprise_id') ?? ''),
    p_decision: decision,
    p_telephone: String(fd.get('telephone') ?? ''),
    p_motif: String(fd.get('motif') ?? '').trim() || null,
  });
  if (error) return { error: messageLisible(error) };
  revalidatePath(PAGE);
  return { ok: decision === 'valide' ? 'Numéro vérifié : les reversements peuvent partir.' : 'Numéro refusé : le motif s’affiche chez le précollecteur.' };
}

/** Reverser par Notch Pay ce qui est dû à un précollecteur. */
export async function reverserAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const par = await administrateur();
  if (!par) return REFUS;
  return bilan(await lancerReversement(String(fd.get('entreprise_id') ?? ''), par), 'reversement');
}

/** Noter un reversement fait hors de l'application, avec sa référence. */
export async function noterReversementManuelAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const par = await administrateur();
  if (!par) return REFUS;
  return bilan(await noterVirementManuel({ entreprise: String(fd.get('entreprise_id') ?? '') }, fd.get('reference'), par), 'reversement');
}

/** Rembourser par Notch Pay le trop-perçu d'un paiement. */
export async function rembourserAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const par = await administrateur();
  if (!par) return REFUS;
  return bilan(await lancerRemboursement(String(fd.get('paiement_id') ?? ''), par), 'remboursement');
}

/** Noter un remboursement fait hors de l'application, avec sa référence. */
export async function noterRemboursementManuelAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const par = await administrateur();
  if (!par) return REFUS;
  return bilan(await noterVirementManuel({ paiement: String(fd.get('paiement_id') ?? '') }, fd.get('reference'), par), 'remboursement');
}

/** Redemander à Notch Pay où en est un virement. */
export async function verifierVirementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  if (!(await administrateur())) return REFUS;
  const r = await actualiserVirement(String(fd.get('reference') ?? ''));
  revalidatePath(PAGE);
  if (!r) return { error: 'Virement introuvable.' };
  if (r.incomplet) return { error: 'Notch Pay n’a pas pu être interrogé : réessayez, ou vérifiez dans son tableau de bord.' };
  return { ok: `Statut chez Notch Pay : ${STATUTS_VIREMENT[r.statut].label}.` };
}

/** Trancher un virement « à vérifier » d'après le tableau de bord Notch Pay. */
export async function trancherVirementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const par = await administrateur();
  if (!par) return REFUS;
  const decision = String(fd.get('decision') ?? '');
  if (decision !== 'reussi' && decision !== 'echoue') return { error: 'Décision inconnue.' };
  const r = await trancherVirement(String(fd.get('reference') ?? ''), decision, fd.get('fournisseur_reference'), par);
  revalidatePath(PAGE);
  revalidatePath('/precollecteur/paiement-en-ligne');
  if (r.error) return { error: r.error };
  return { ok: decision === 'reussi' ? 'Noté reçu.' : 'Noté jamais parti : les paiements repartiront avec le prochain reversement.' };
}
