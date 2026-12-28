/**
 * Surveillance : passage des tâches noté (migration 20261228000040), page
 * /api/sante/complet, et script lancé par GitHub, joué contre un faux site.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const rpc = vi.hoisted(() => vi.fn());
const service = vi.hoisted(() => ({ clientService: vi.fn() }));
vi.mock('@/lib/supabase-service', () => service);

import { suivreTache } from '@/lib/taches';
import { GET } from '@/app/api/sante/complet/route';
import { surveiller } from '@/scripts/surveillance.mjs';

let journal: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: null, error: null });
  service.clientService.mockReset().mockReturnValue({ rpc });
  journal = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('suivreTache', () => {
  it.each([[200, true], [500, false]])('réponse %i : passage noté, réussi = %s', async (status, reussi) => {
    const r = await suivreTache('identites', async () => new Response('bilan', { status }));
    expect(r.status).toBe(status);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('noter_tache', { p_tache: 'identites', p_reussi: reussi });
  });

  it('passage impossible à noter : la réponse de la tâche ne change pas', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'refus' } });
    expect((await suivreTache('reversements', async () => new Response('x'))).status).toBe(200);
    rpc.mockRejectedValue(new Error('réseau'));
    expect((await suivreTache('reversements', async () => new Response('x'))).status).toBe(200);
    expect(journal).toHaveBeenCalledTimes(2);
  });

  it('chaque tâche de vercel.json est suivie, sous un nom connu de la base', () => {
    const racine = join(__dirname, '../..');
    const { crons } = JSON.parse(readFileSync(join(racine, 'vercel.json'), 'utf8')) as { crons: { path: string }[] };
    const sql = readFileSync(join(racine, '../../supabase/migrations/20261228000040_suivi_taches.sql'), 'utf8');
    expect(crons.length).toBeGreaterThan(0);
    for (const { path } of crons) {
      const nom = readFileSync(join(racine, 'app', path, 'route.ts'), 'utf8').match(/suivreTache\('(\w+)'/)?.[1];
      expect(nom, path).toBeTruthy();
      expect(sql).toContain(`('${nom}',`);
    }
  });
});

describe('/api/sante/complet', () => {
  const taches = (...t: [string, string][]) => ({ data: t.map(([tache, etat]) => ({ tache, etat })), error: null });

  it('tout va bien : 200', async () => {
    rpc.mockResolvedValue(taches(['identites', 'ok'], ['reversements', 'en_attente']));
    const r = await GET();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, base: 'ok', taches: { identites: 'ok', reversements: 'en_attente' } });
  });

  it.each(['echec', 'retard', 'absente', 'inattendu'])('une tâche « %s » : 503, jamais en cache', async (etat) => {
    rpc.mockResolvedValue(taches(['identites', 'ok'], ['indicateurs', etat]));
    const r = await GET();
    expect(r.status).toBe(503);
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('aucune tâche, base en panne ou clé absente : 503, sans dire pourquoi', async () => {
    rpc.mockResolvedValue(taches());
    expect((await GET()).status).toBe(503);
    rpc.mockResolvedValue({ data: null, error: { message: 'détail interne' } });
    const r = await GET();
    expect(r.status).toBe(503);
    expect(await r.text()).toBe('{"ok":false,"base":"panne","taches":{}}');
    service.clientService.mockReturnValue(null);
    expect((await GET()).status).toBe(503);
  });
});

describe('script de surveillance', () => {
  type Reponse = () => Response;
  const page: Reponse = () => new Response('<title>MyKlinTown</title>');
  const sante = (corps: unknown, status = 200): Reponse => () => Response.json(corps, { status });
  const saine = sante({ ok: true, base: 'ok', taches: { identites: 'ok' } });
  const lancer = async (faux: Record<string, Reponse>, options = {}) => {
    const aller = vi.fn(async (url: string | URL | Request) => ({ '/': page, '/login': page, '/api/sante/complet': saine, ...faux })[new URL(String(url)).pathname]!());
    return { problemes: (await surveiller({ site: 'http://faux.test', pause: 0, aller, ...options })) as string[], aller };
  };

  it('tout répond : aucun problème, un seul essai par page', async () => {
    const { problemes, aller } = await lancer({});
    expect(problemes).toEqual([]);
    expect(aller).toHaveBeenCalledTimes(3);
  });

  it('un raté passager ne déclenche pas d’alerte', async () => {
    let n = 0;
    const { problemes } = await lancer({ '/': () => (++n < 3 ? new Response('', { status: 500 }) : page()) });
    expect(problemes).toEqual([]);
    expect(n).toBe(3);
  });

  it.each<[string, Record<string, Reponse>, RegExp]>([
    ['page en erreur', { '/login': () => new Response('', { status: 500 }) }, /\/login : réponse 500/],
    ['autre page à la place du site', { '/': () => new Response('Deployment paused') }, /ne contient pas/],
    ['site injoignable', { '/': () => { throw new TypeError('fetch failed'); } }, /injoignable/],
    ['contrôle arrêté par Vercel', { '/': () => new Response('', { status: 403, headers: { 'x-vercel-mitigated': 'challenge' } }) }, /Vercel a arrêté/],
    ['base en panne', { '/api/sante/complet': sante({ ok: false, base: 'panne', taches: {} }, 503) }, /base de données/],
    ['tâche en retard', { '/api/sante/complet': sante({ ok: false, base: 'ok', taches: { identites: 'retard', rapprochement: 'ok' } }, 503) }, /^Tâche « Effacement des photos de CNI » : aucun passage/],
    ['aucune tâche suivie', { '/api/sante/complet': sante({ ok: false, base: 'ok', taches: {} }, 503) }, /état anormal/],
    ['page de santé absente', { '/api/sante/complet': () => new Response('', { status: 404 }) }, /réponse 404/],
    ['réponse illisible', { '/api/sante/complet': page }, /illisible/],
  ])('%s : une alerte, claire', async (_, faux, attendu) => {
    const { problemes } = await lancer(faux);
    expect(problemes).toHaveLength(1);
    expect(problemes[0]).toMatch(attendu);
  });

  it('sur une PR : les pages seulement', async () => {
    const { aller } = await lancer({}, { pagesSeulement: true });
    expect(aller).toHaveBeenCalledTimes(2);
  });
});
