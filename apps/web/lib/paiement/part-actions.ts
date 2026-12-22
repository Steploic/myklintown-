'use server';

import { revalidatePath } from 'next/cache';
import { getSupabase, row, rpc, utilisateurCourant } from '@/lib/server';
import { messageLisible } from '@/lib/format';
import type { ActionState } from '@/lib/types';
import type { ResultatDeclaration } from './actions';
import { erreurChoixMoyen } from './direct';
import { MESSAGE_VERSEMENT } from './part';

/**
 * Part de MyKlinTown (migration 20261221000038). La base contrôle chaque appel
 * (gérant pour déclarer, équipe pour confirmer, noter, fixer les numéros) ;
 * ces actions ne font que transmettre et traduire les refus, sauf un numéro de
 * téléphone tapé comme code marchand, que la base accepte (`erreurChoixMoyen`).
 */

const PAGE_PRECOLLECTEUR = '/precollecteur/part-myklintown';
const PAGE_EQUIPE = '/dashboard/parts';

/**
 * Le gérant déclare un versement fait sur un numéro de MyKlinTown.
 * Ne revalide rien : la confirmation reste affichée, puis le composant met la
 * page à jour (voir `declarerPaiementAction`).
 */
export async function declarerVersementAction(methode: string, reference: string, montant: number): Promise<ResultatDeclaration> {
  const supabase = await getSupabase();
  const user = await utilisateurCourant(supabase);
  if (!user) return { error: 'Session expirée : reconnectez-vous.' };
  const { error } = await rpc(supabase, 'declarer_versement_part', {
    p_methode: methode,
    p_reference: reference,
    p_montant: Math.round(montant),
  });
  if (error) return { error: messageLisible(error) };
  return { ok: MESSAGE_VERSEMENT };
}

async function administrateur(): Promise<boolean> {
  const supabase = await getSupabase();
  const user = await utilisateurCourant(supabase);
  if (!user) return false;
  const { data } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
  return row<{ role: string }>(data)?.role === 'admin';
}

const REFUS: ActionState = { error: 'Réservé aux administrateurs MyKlinTown.' };

function rafraichir() {
  revalidatePath(PAGE_EQUIPE);
  revalidatePath(PAGE_PRECOLLECTEUR);
  revalidatePath('/precollecteur', 'layout');
}

/** L'équipe confirme (argent reçu) ou rejette (avec un motif) un versement déclaré. */
export async function traiterVersementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  if (!(await administrateur())) return REFUS;
  const confirmer = fd.get('decision') === 'confirmer';
  const supabase = await getSupabase();
  const { error } = await rpc(supabase, 'traiter_versement_part', {
    p_versement: String(fd.get('versement_id') ?? ''),
    p_confirmer: confirmer,
    p_motif: confirmer ? null : String(fd.get('motif') ?? ''),
  });
  if (error) return { error: messageLisible(error) };
  rafraichir();
  return { ok: confirmer ? 'Versement confirmé.' : 'Versement rejeté : le gérant voit le motif.' };
}

/** L'équipe note un versement reçu (espèces au bureau, virement, Mobile Money sans déclaration). */
export async function noterVersementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  if (!(await administrateur())) return REFUS;
  const supabase = await getSupabase();
  const { error } = await rpc(supabase, 'noter_versement_part', {
    p_entreprise: String(fd.get('entreprise_id') ?? ''),
    p_methode: String(fd.get('methode') ?? ''),
    p_reference: String(fd.get('reference') ?? ''),
    p_montant: Math.round(Number(fd.get('montant') ?? 0)),
  });
  if (error) return { error: messageLisible(error) };
  rafraichir();
  return { ok: 'Versement noté et confirmé.' };
}

/** L'équipe fixe le code marchand ou le numéro où MyKlinTown reçoit les parts. */
export async function definirMoyenMyklintownAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  if (!(await administrateur())) return REFUS;
  const type = String(fd.get('type') ?? '');
  const valeur = String(fd.get('valeur') ?? '');
  const erreurChoix = erreurChoixMoyen(type, valeur);
  if (erreurChoix) return { error: erreurChoix };
  const supabase = await getSupabase();
  const { error } = await rpc(supabase, 'definir_moyen_myklintown', {
    p_operateur: String(fd.get('operateur') ?? ''),
    p_type: type,
    p_valeur: valeur,
    p_titulaire: String(fd.get('titulaire') ?? ''),
  });
  if (error) return { error: messageLisible(error) };
  rafraichir();
  return { ok: 'Enregistré : les précollecteurs versent désormais sur ce moyen.' };
}

/** L'équipe retire le moyen d'un opérateur. */
export async function retirerMoyenMyklintownAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  if (!(await administrateur())) return REFUS;
  const supabase = await getSupabase();
  const { error } = await rpc(supabase, 'retirer_moyen_myklintown', { p_operateur: String(fd.get('operateur') ?? '') });
  if (error) return { error: messageLisible(error) };
  rafraichir();
  return { ok: 'Retiré.' };
}
