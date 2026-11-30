/**
 * Effacement des photos de CNI (migration 20261130000033) : par la clé service
 * seulement, les fichiers d'abord, puis les lignes des photos échues.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effacerIdentitesEchues, effacerPhotoRemplacee } from '@/lib/identite-effacement';

function faux({
  lignes = [] as { chemin: string; motif: string }[],
  erreurRpc = null as { message: string } | null,
  erreurStockage = null as { message: string } | null,
  erreurLignes = null as { message: string } | null,
} = {}) {
  const appels = { rpc: [] as unknown[], remove: [] as string[][], seau: [] as string[], delete: [] as unknown[] };
  const client = {
    rpc: vi.fn(async (fn: string, args: unknown) => {
      appels.rpc.push([fn, args]);
      return { data: erreurRpc ? null : lignes, error: erreurRpc };
    }),
    storage: {
      from: (seau: string) => {
        appels.seau.push(seau);
        return {
          remove: vi.fn(async (chemins: string[]) => {
            appels.remove.push(chemins);
            return { data: [], error: erreurStockage };
          }),
        };
      },
    },
    from: (table: string) => ({
      delete: () => ({
        in: async (col: string, valeurs: string[]) => {
          appels.delete.push([table, col, valeurs]);
          return { error: erreurLignes };
        },
      }),
    }),
  };
  return { client: client as unknown as SupabaseClient, appels };
}

describe('effacement quotidien des photos de CNI', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('sans clé service : rien n’est fait', async () => {
    expect(await effacerIdentitesEchues(null)).toBeNull();
  });

  it('fichiers effacés dans le seau `identites`, puis les lignes des photos échues seulement', async () => {
    const { client, appels } = faux({
      lignes: [
        { chemin: 'e/emp/recto-1.jpg', motif: 'echue' },
        { chemin: 'e/emp/verso-2.jpg', motif: 'echue' },
        { chemin: 'e/responsable/recto-3.jpg', motif: 'orpheline' },
      ],
    });
    expect(await effacerIdentitesEchues(client)).toEqual({ echues: 2, orphelines: 1, erreurs: 0 });
    expect(appels.rpc).toEqual([['identites_a_effacer', { p_limite: 500 }]]);
    expect(appels.seau).toEqual(['identites']);
    expect(appels.remove).toEqual([['e/emp/recto-1.jpg', 'e/emp/verso-2.jpg', 'e/responsable/recto-3.jpg']]);
    expect(appels.delete).toEqual([['pieces_identite', 'chemin', ['e/emp/recto-1.jpg', 'e/emp/verso-2.jpg']]]);
  });

  it('rien à effacer : aucun appel au stockage', async () => {
    const { client, appels } = faux();
    expect(await effacerIdentitesEchues(client)).toEqual({ echues: 0, orphelines: 0, erreurs: 0 });
    expect(appels.remove).toEqual([]);
  });

  it('stockage en échec : les lignes restent (la photo n’est pas oubliée), erreur comptée', async () => {
    const { client, appels } = faux({ lignes: [{ chemin: 'e/emp/recto-1.jpg', motif: 'echue' }], erreurStockage: { message: 'réseau' } });
    expect(await effacerIdentitesEchues(client)).toEqual({ echues: 0, orphelines: 0, erreurs: 1 });
    expect(appels.delete).toEqual([]);
  });

  it('lignes en échec : erreur comptée, la tâche paraîtra en échec', async () => {
    const { client } = faux({ lignes: [{ chemin: 'e/emp/recto-1.jpg', motif: 'echue' }], erreurLignes: { message: 'refus' } });
    expect(await effacerIdentitesEchues(client)).toEqual({ echues: 0, orphelines: 0, erreurs: 1 });
  });

  it('base sans la migration 0033 : rien à effacer ; autre erreur : levée', async () => {
    const absente = faux({ erreurRpc: { message: 'Could not find the function public.identites_a_effacer(p_limite) in the schema cache' } });
    expect(await effacerIdentitesEchues(absente.client)).toEqual({ echues: 0, orphelines: 0, erreurs: 0 });
    const panne = faux({ erreurRpc: { message: 'permission denied for function identites_a_effacer' } });
    await expect(effacerIdentitesEchues(panne.client)).rejects.toThrow(/illisibles/);
  });

  it('photo remplacée : effacée tout de suite ; sans clé ou en échec, laissée à la tâche du lendemain', async () => {
    const ok = faux();
    expect(await effacerPhotoRemplacee('e/responsable/recto-1.jpg', ok.client)).toBe(true);
    expect(ok.appels.remove).toEqual([['e/responsable/recto-1.jpg']]);
    expect(await effacerPhotoRemplacee('e/responsable/recto-1.jpg', null)).toBe(false);
    expect(await effacerPhotoRemplacee('e/responsable/recto-1.jpg', faux({ erreurStockage: { message: 'x' } }).client)).toBe(false);
  });
});
