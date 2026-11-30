/**
 * Routes des photos de CNI (migration 20261130000033) : ouverture d’une photo
 * par un lien signé de 60 s, et tâche quotidienne d’effacement.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const effacement = vi.hoisted(() => ({ effacerIdentitesEchues: vi.fn(), effacerPhotoRemplacee: vi.fn() }));
const serveur = vi.hoisted(() => ({ getSupabase: vi.fn() }));
vi.mock('@/lib/identite-effacement', () => effacement);
vi.mock('@/lib/server', () => serveur);

describe('tâche quotidienne /api/taches/identites', () => {
  const appel = async (autorisation?: string) => {
    const { GET } = await import('@/app/api/taches/identites/route');
    return GET(new Request('http://test/api/taches/identites', { headers: autorisation ? { authorization: autorisation } : {} }));
  };
  // Accolades : une fonction rendue par beforeEach serait rappelée en nettoyage après le test.
  beforeEach(() => {
    effacement.effacerIdentitesEchues.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it('fermée sans CRON_SECRET, et sans le bon jeton', async () => {
    vi.stubEnv('CRON_SECRET', '');
    expect((await appel('Bearer ')).status).toBe(401);
    vi.stubEnv('CRON_SECRET', 'secret-du-planificateur');
    for (const mauvais of [undefined, 'secret-du-planificateur', 'Bearer autre']) expect((await appel(mauvais)).status).toBe(401);
    expect(effacement.effacerIdentitesEchues).not.toHaveBeenCalled();
  });

  it('appel planifié : bilan rendu ; 500 si un effacement a échoué ou si la base répond mal', async () => {
    vi.stubEnv('CRON_SECRET', 'secret-du-planificateur');
    effacement.effacerIdentitesEchues.mockResolvedValue({ echues: 2, orphelines: 1, erreurs: 0 });
    const r = await appel('Bearer secret-du-planificateur');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, actif: true, echues: 2, orphelines: 1, erreurs: 0 });
    effacement.effacerIdentitesEchues.mockResolvedValue({ echues: 0, orphelines: 0, erreurs: 3 });
    expect((await appel('Bearer secret-du-planificateur')).status).toBe(500);
    effacement.effacerIdentitesEchues.mockResolvedValue(null);
    expect(await (await appel('Bearer secret-du-planificateur')).json()).toEqual({ ok: true, actif: false });
  });

  it('base injoignable : 500, la tâche reprend demain', async () => {
    vi.stubEnv('CRON_SECRET', 'secret-du-planificateur');
    const journal = vi.spyOn(console, 'error').mockImplementation(() => {});
    effacement.effacerIdentitesEchues.mockImplementation(async () => {
      throw new Error('base injoignable');
    });
    expect((await appel('Bearer secret-du-planificateur')).status).toBe(500);
    expect(journal).toHaveBeenCalledWith('Effacement des photos de CNI', expect.any(Error));
    journal.mockRestore();
  });
});

describe('ouverture d’une photo /api/identite/[id]', () => {
  const ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
  const session = ({ user = { id: 'u' } as { id: string } | null, chemin = 'e/responsable/recto-1.jpg' as string | null, signe = 'https://x.supabase.co/storage/v1/object/sign/identites/e?token=t' } = {}) => {
    const signer = vi.fn(async () => ({ data: signe ? { signedUrl: signe } : null, error: signe ? null : { message: 'refus' } }));
    serveur.getSupabase.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user } }) },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: chemin ? { chemin } : null }) }) }) }),
      storage: { from: () => ({ createSignedUrl: signer }) },
    });
    return signer;
  };
  const ouvrir = async (id: string) => {
    const { GET } = await import('@/app/api/identite/[id]/route');
    return GET(new Request(`http://test/api/identite/${id}`), { params: Promise.resolve({ id }) });
  };

  it('le gérant ou l’équipe : lien signé de 60 s, jamais mis en cache ni transmis comme provenance', async () => {
    const signer = session();
    const r = await ouvrir(ID);
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toMatch(/token=t$/);
    expect(r.headers.get('cache-control')).toMatch(/no-store/);
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
    expect(signer).toHaveBeenCalledWith('e/responsable/recto-1.jpg', 60);
  });

  it('sans session : 401 ; photo invisible pour ce compte (RLS) ou identifiant faux : 404, sans rien dire de plus', async () => {
    session({ user: null });
    expect((await ouvrir(ID)).status).toBe(401);
    session({ chemin: null });
    expect((await ouvrir(ID)).status).toBe(404);
    session({ signe: '' });
    expect((await ouvrir(ID)).status).toBe(404);
    session();
    expect((await ouvrir('../../etc')).status).toBe(404);
  });
});
