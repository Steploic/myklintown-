import type { SupabaseClient } from '@supabase/supabase-js';
import { SEAU_IDENTITES } from './identite';
import { clientService } from './supabase-service';

/**
 * Effacement des photos de CNI (migration 20261130000033), avec la clé service :
 * aucun compte n'a le droit de supprimer une photo, pas même son gérant.
 *
 *   • échues : l'employé est parti il y a plus de 3 ans ;
 *   • orphelines : fichiers du seau qui ne sont plus enregistrés depuis un
 *     jour (photo remplacée, envoi abandonné, entreprise ou employé supprimé).
 *
 * Les fichiers partent par l'API de stockage (Supabase refuse de les effacer
 * en SQL), puis les lignes des photos échues.
 */
export interface BilanEffacement {
  echues: number;
  orphelines: number;
  erreurs: number;
}

const LOT = 500;

export async function effacerIdentitesEchues(service: SupabaseClient | null = clientService()): Promise<BilanEffacement | null> {
  if (!service) return null;
  const { data, error } = await service.rpc('identites_a_effacer', { p_limite: LOT });
  if (error) {
    // Base sans la migration 0033 : rien à effacer.
    if (/identites_a_effacer/.test(error.message) && /could not find|does not exist|schema cache/i.test(error.message)) {
      return { echues: 0, orphelines: 0, erreurs: 0 };
    }
    throw new Error(`Photos de CNI à effacer illisibles : ${error.message}`);
  }
  const lignes = (Array.isArray(data) ? data : []) as { chemin: string; motif: string }[];
  if (!lignes.length) return { echues: 0, orphelines: 0, erreurs: 0 };

  const { error: errFichiers } = await service.storage.from(SEAU_IDENTITES).remove(lignes.map((l) => l.chemin));
  if (errFichiers) {
    console.error('Effacement des photos de CNI (stockage)', errFichiers.message);
    return { echues: 0, orphelines: 0, erreurs: lignes.length };
  }
  const echues = lignes.filter((l) => l.motif === 'echue').map((l) => l.chemin);
  let erreurs = 0;
  if (echues.length) {
    const { error: errLignes } = await service.from('pieces_identite').delete().in('chemin', echues);
    if (errLignes) {
      console.error('Effacement des photos de CNI (lignes)', errLignes.message);
      erreurs = echues.length;
    }
  }
  return {
    echues: erreurs ? 0 : echues.length,
    orphelines: lignes.length - echues.length,
    erreurs,
  };
}

/**
 * Photo remplacée : effacée tout de suite. En cas d'échec (clé service absente,
 * réseau), la tâche quotidienne la retrouve le lendemain comme orpheline.
 */
export async function effacerPhotoRemplacee(chemin: string, service: SupabaseClient | null = clientService()): Promise<boolean> {
  if (!service || !chemin) return false;
  try {
    const { error } = await service.storage.from(SEAU_IDENTITES).remove([chemin]);
    return !error;
  } catch {
    return false;
  }
}
