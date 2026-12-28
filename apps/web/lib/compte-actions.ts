'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getSupabase, rpc } from '@/lib/server';
import { normaliserNom } from '@/lib/metier';
import type { ActionState } from '@/lib/types';
import { estMotDePasseFacile, MESSAGE_MOT_DE_PASSE_FACILE, messageLisible } from '@/lib/format';

/** Nom et téléphone du compte connecté (le rôle, lui, reste verrouillé en base). */
export async function majProfilAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const supabase = await getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Session expirée : reconnectez-vous.' };
  const nom = normaliserNom(String(fd.get('nom') ?? ''));
  if (!nom) return { error: 'Le nom est obligatoire.' };
  const telephone = String(fd.get('telephone') ?? '').trim() || null;
  const { error } = await supabase.from('profiles').update({ nom_complet: nom, telephone }).eq('id', user.id);
  if (error) return { error: 'Enregistrement impossible. Réessayez.' };
  revalidatePath('/', 'layout');
  return { ok: 'Profil mis à jour.' };
}

export async function changerMotDePasseAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const motDePasse = String(fd.get('password') ?? '');
  if (motDePasse.length < 8) return { error: 'Le mot de passe doit faire au moins 8 caractères.' };
  if (motDePasse !== String(fd.get('confirmation') ?? '')) {
    return { error: 'Les deux mots de passe ne sont pas identiques.' };
  }
  const supabase = await getSupabase();
  const { error } = await supabase.auth.updateUser({ password: motDePasse });
  if (error) {
    // À tester d'abord : ce refus dit aussi « choose a different one ».
    if (estMotDePasseFacile(error)) return { error: MESSAGE_MOT_DE_PASSE_FACILE };
    return {
      error: /different|same/i.test(error.message)
        ? 'Choisissez un mot de passe différent de l’actuel.'
        : 'Le mot de passe n’a pas pu être changé. Réessayez.',
    };
  }
  return { ok: 'Mot de passe changé.' };
}

/**
 * Le ménage déjà servi rattache son compte à la fiche créée par son
 * précollecteur : code de l'étiquette (MKT-…) + téléphone enregistré.
 */
export async function rattacherCompteAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const code = String(fd.get('code') ?? '').trim().toUpperCase();
  const telephone = String(fd.get('telephone') ?? '').trim();
  if (!/^MKT-[A-Z0-9]{4,}$/.test(code)) return { error: 'Le code figure sur votre étiquette : il commence par « MKT- ».' };
  if (!telephone) return { error: 'Indiquez le téléphone donné à votre précollecteur.' };
  const supabase = await getSupabase();
  const { data, error } = await rpc(supabase, 'rattacher_mon_compte', { p_code: code, p_telephone: telephone });
  if (error) {
    return {
      error: /function|schema cache/i.test(error.message)
        ? 'Cette fonction n’est pas encore activée. Réessayez plus tard.'
        : messageLisible(error),
    };
  }
  // Depuis 20261113000021, un essai refusé ne lève plus d'erreur (sa trace doit
  // rester, pour limiter les essais) : la base renvoie NULL.
  if (!data) return { error: 'Code ou téléphone incorrect. Vérifiez votre étiquette, ou demandez à votre précollecteur.' };
  // Le ménage avait aussi demandé un devis (liste d'attente) : il a maintenant
  // son précollecteur, la demande est retirée pour ne plus s'afficher aux
  // autres. Sans demande en cours, la base répond « Aucune demande » : ignoré.
  await rpc(supabase, 'annuler_demande_devis');
  revalidatePath('/citoyen', 'layout');
  redirect('/citoyen?rattache=1');
}
