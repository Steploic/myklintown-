'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireEntreprise } from '@/lib/precollecteur/context';
import { requireEmploye } from '@/lib/employe/context';
import { getCurrentProfile } from '@/lib/get-profile';
import { getSupabase, rpc } from '@/lib/server';
import { erreurCodeEtiquette, lireCodeEtiquette, lireQuantite, MAX_LOT_EQUIPE, MAX_LOT_GERANT } from '@/lib/etiquettes';
import { normaliserNom } from '@/lib/metier';
import { messageLisible } from '@/lib/format';
import type { ActionState } from '@/lib/types';

/**
 * Stock d'étiquettes QR génériques (migration 20261212000036). Toutes les
 * règles (qui émet, qui pose, une seule pose par code) sont dans la base ; ici,
 * on lit le formulaire et on rafraîchit les pages.
 */

const txt = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? '').trim();
  return v === '' ? null : v;
};
const num = (fd: FormData, k: string) => {
  const v = txt(fd, k);
  if (v === null) return null;
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

function rafraichirStock() {
  revalidatePath('/precollecteur/etiquettes');
  revalidatePath('/dashboard/etiquettes');
}

/** Le gérant émet un lot pour son entreprise (dossier validé). */
export async function emettreLotAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const { supabase, entreprise } = await requireEntreprise();
  const q = lireQuantite(fd.get('quantite'), MAX_LOT_GERANT);
  if ('error' in q) return { error: q.error };
  const { error } = await rpc(supabase, 'emettre_lot_etiquettes', {
    p_quantite: q.quantite,
    p_entreprise: entreprise.id,
    p_libelle: txt(fd, 'libelle'),
  });
  if (error) return { error: messageLisible(error) };
  rafraichirStock();
  return { ok: `${q.quantite.toLocaleString('fr-FR')} étiquettes émises : imprimez la planche du lot.` };
}

/** L'équipe MyKlinTown émet un lot : au stock central, ou confié d'emblée. */
export async function emettreLotEquipeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const profil = await getCurrentProfile();
  if (profil?.role !== 'admin') return { error: 'Réservé à l’équipe MyKlinTown.' };
  const supabase = await getSupabase();
  const q = lireQuantite(fd.get('quantite'), MAX_LOT_EQUIPE);
  if ('error' in q) return { error: q.error };
  const { error } = await rpc(supabase, 'emettre_lot_etiquettes', {
    p_quantite: q.quantite,
    p_entreprise: txt(fd, 'entreprise_id'),
    p_libelle: txt(fd, 'libelle'),
  });
  if (error) return { error: messageLisible(error) };
  rafraichirStock();
  return { ok: `Lot de ${q.quantite.toLocaleString('fr-FR')} étiquettes émis.` };
}

/** L'équipe MyKlinTown confie un lot intact à un précollecteur (ou le reprend au stock central). */
export async function confierLotAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const supabase = await getSupabase();
  const { error } = await rpc(supabase, 'confier_lot_etiquettes', {
    p_lot: String(fd.get('lot') ?? ''),
    p_entreprise: txt(fd, 'entreprise_id'),
  });
  if (error) return { error: messageLisible(error) };
  rafraichirStock();
  return { ok: txt(fd, 'entreprise_id') ? 'Lot confié.' : 'Lot revenu au stock central.' };
}

/**
 * Le gérant colle une étiquette du stock sur une fiche existante (étiquette
 * perdue ou abîmée, client importé) : le code de la fiche change.
 */
export async function rattacherEtiquetteAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const { supabase } = await requireEntreprise();
  const client = String(fd.get('client') ?? '');
  const code = lireCodeEtiquette(txt(fd, 'etiquette'));
  const invalide = erreurCodeEtiquette(code);
  if (invalide) return { error: invalide };
  if (fd.get('confirme') !== 'on') {
    return { error: 'Cochez la case : l’ancienne étiquette de ce foyer ne servira plus.' };
  }
  const { error } = await rpc(supabase, 'rattacher_etiquette', { p_client: client, p_code: code });
  if (error) return { error: messageLisible(error) };
  revalidatePath('/precollecteur', 'layout');
  revalidatePath('/employe', 'layout');
  return { ok: `Étiquette ${code} posée : c’est désormais le code de ce foyer.` };
}

/**
 * Inscription d'un foyer au portail, par l'agent (ou le gérant) : fiche
 * courte avec l'étiquette du stock. Le gérant fixe le tarif ensuite.
 * Il faut du réseau : cette création ne se met pas en attente sur le téléphone.
 */
export async function inscrireFoyerAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const { supabase, entreprise } = await requireEmploye();
  const code = lireCodeEtiquette(txt(fd, 'etiquette'));
  const invalide = erreurCodeEtiquette(code);
  if (invalide) return { error: invalide };
  const nom = normaliserNom(txt(fd, 'nom'));
  if (!nom) return { error: 'Le nom du foyer est obligatoire.' };
  const telephone = txt(fd, 'telephone');
  if ((telephone ?? '').replace(/\D/g, '').length < 9) {
    return { error: 'Le téléphone du foyer est obligatoire (9 chiffres) : l’abonné en aura besoin pour rattacher son compte.' };
  }
  const { data, error } = await rpc(supabase, 'inscrire_foyer_portail', {
    p_entreprise: entreprise.id,
    p_code: code,
    p_nom: nom,
    p_telephone: telephone,
    p_quartier: normaliserNom(txt(fd, 'quartier')) || null,
    p_adresse: txt(fd, 'adresse'),
    p_lat: num(fd, 'lat'),
    p_lng: num(fd, 'lng'),
  });
  if (error || !data) return { error: messageLisible(error ?? 'Inscription refusée.') };
  revalidatePath('/precollecteur', 'layout');
  redirect(`/employe/inscrire?inscrit=${encodeURIComponent(code)}`);
}
