/**
 * Suivi des tâches planifiées (migration 20261228000040) : chaque tâche note
 * son passage ; /api/sante/complet dit lesquelles ont échoué ou ne passent plus.
 */
import { clientService } from '@/lib/supabase-service';

export type Tache = 'identites' | 'rapprochement' | 'reversements';

/** États qui ne demandent rien. Tout autre état, même inconnu, est une alerte. */
export const ETATS_SAINS: readonly string[] = ['ok', 'en_attente'];

/**
 * Lance la tâche, puis note si elle a réussi (réponse 2xx). Ne pas réussir à
 * noter ne change jamais la réponse de la tâche : la surveillance verra un retard.
 */
export async function suivreTache<R extends Response>(tache: Tache, lancer: () => Promise<R>): Promise<R> {
  const reponse = await lancer();
  try {
    const service = clientService();
    if (service) {
      const { error } = await service.rpc('noter_tache', { p_tache: tache, p_reussi: reponse.ok });
      if (error) throw error;
    }
  } catch (e) {
    console.error(`Passage de la tâche « ${tache} » non noté`, e);
  }
  return reponse;
}
