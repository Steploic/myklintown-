'use server';

import { revalidatePath } from 'next/cache';
import { rpc } from '@/lib/server';
import { requireEntreprise } from './context';
import { FACES, type Face } from '@/lib/identite';
import { effacerPhotoRemplacee } from '@/lib/identite-effacement';
import { messageLisible } from '@/lib/format';
import type { ActionState } from '@/lib/types';

/**
 * Photo de CNI déjà téléversée par le navigateur dans le seau `identites` : le
 * gérant l'enregistre (la base vérifie l'entreprise, l'employé, le chemin et,
 * pour un employé, la case d'information). La photo remplacée est effacée.
 */
export async function enregistrerPieceIdentiteAction(input: {
  employeId: string | null;
  face: Face;
  chemin: string;
  informationLue: boolean;
}): Promise<ActionState> {
  const { supabase } = await requireEntreprise();
  if (!FACES.includes(input.face)) return { error: 'Face inconnue.' };
  const { data, error } = await rpc(supabase, 'enregistrer_piece_identite', {
    p_employe: input.employeId,
    p_face: input.face,
    p_chemin: input.chemin,
    p_information_lue: !!input.informationLue,
  });
  if (error) return { error: messageLisible(error) };
  if (typeof data === 'string' && data) await effacerPhotoRemplacee(data);
  revalidatePath('/precollecteur', 'layout');
  return { ok: 'Photo enregistrée.' };
}
