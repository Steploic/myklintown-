/**
 * Planifier une tournée sur la carte (migration 20261130000032) : secteur
 * tracé, quartiers, lecture du formulaire, libellés, et l'appel de
 * `planifier_tournee` par l'action serveur.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  aireM2,
  clientsDansTrace,
  cleQuartier,
  contourDuTrace,
  dansPolygone,
  libellePerimetre,
  lireChoix,
  lireTrace,
  MAX_POINTS_TRACE,
  quartiersEntiers,
  regrouperQuartiers,
  traceDuContour,
  type ClientPlanif,
  type LatLng,
} from '@/lib/tournees-carte';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';

// Un carré d'environ 1,1 km de côté au centre de Yaoundé.
const CARRE: LatLng[] = [[3.84, 11.49], [3.84, 11.5], [3.85, 11.5], [3.85, 11.49]];

const client = (id: string, quartier: string | null, pos: LatLng | null, ton = 'ok'): ClientPlanif => ({
  id,
  nom: `Foyer ${id.slice(0, 4)}`,
  quartier,
  lat: pos?.[0] ?? null,
  lng: pos?.[1] ?? null,
  ton,
});

const formulaire = (champs: [string, string][]) => {
  const fd = new FormData();
  for (const [k, v] of champs) fd.append(k, v);
  return fd;
};

describe('secteur tracé', () => {
  it('un point est dans le secteur, ou dehors', () => {
    expect(dansPolygone([3.845, 11.495], CARRE)).toBe(true);
    expect(dansPolygone([3.86, 11.495], CARRE)).toBe(false);
    expect(dansPolygone([3.845, 11.51], CARRE)).toBe(false);
    // Moins de trois sommets : rien n'est dedans.
    expect(dansPolygone([3.845, 11.495], CARRE.slice(0, 2))).toBe(false);
  });

  it('un secteur en « L » (concave) n\'attrape pas le creux', () => {
    const L_: LatLng[] = [[0, 0], [0, 2], [1, 2], [1, 1], [2, 1], [2, 0]];
    expect(dansPolygone([0.5, 1.5], L_)).toBe(true);
    expect(dansPolygone([1.5, 0.5], L_)).toBe(true);
    expect(dansPolygone([1.5, 1.5], L_)).toBe(false);
  });

  it('surface approchée : un carré de 0,01° à Yaoundé fait environ 1,2 km²', () => {
    const a = aireM2(CARRE);
    expect(a).toBeGreaterThan(1.15e6);
    expect(a).toBeLessThan(1.3e6);
    expect(aireM2(CARRE.slice(0, 2))).toBe(0);
  });

  it('le tracé devient un contour GeoJSON fermé, en [lng, lat], et se relit', () => {
    const c = contourDuTrace(CARRE)!;
    expect(c.type).toBe('Polygon');
    expect(c.coordinates[0]).toHaveLength(5);
    expect(c.coordinates[0]![0]).toEqual([11.49, 3.84]);
    expect(c.coordinates[0]![4]).toEqual(c.coordinates[0]![0]);
    expect(traceDuContour(c)).toEqual(CARRE);
    expect(traceDuContour(null)).toEqual([]);
  });

  it('un tracé que la base refuserait est oublié (il ne fait que décrire la tournée)', () => {
    expect(contourDuTrace(CARRE.slice(0, 2))).toBeNull();
    // Trois points dans un mouchoir de poche : moins de 100 m².
    expect(contourDuTrace([[3.84, 11.49], [3.84, 11.49001], [3.84001, 11.49]])).toBeNull();
    const trop: LatLng[] = Array.from({ length: MAX_POINTS_TRACE + 1 }, (_, i) => [3.84 + Math.sin(i) / 100, 11.49 + Math.cos(i) / 100]);
    expect(contourDuTrace(trop)).toBeNull();
    // Les points illisibles sont écartés, le reste est gardé.
    expect(contourDuTrace([...CARRE, [Number.NaN, 11.5], [95, 11.5]])!.coordinates[0]).toHaveLength(5);
  });

  it('seuls les clients avec une position peuvent être dans le secteur', () => {
    const clients = [client(U1, 'Nsam', [3.845, 11.495]), client(U2, 'Nsam', null), client(U3, null, [3.9, 11.6])];
    expect(clientsDansTrace(clients, CARRE)).toEqual([U1]);
  });
});

describe('quartiers', () => {
  it('« Mvog-Ada », « mvog ada » et « MVOG-ADA » sont le même quartier', () => {
    expect(cleQuartier('Mvog-Ada')).toBe('mvog ada');
    expect(cleQuartier('  MVOG-ADA ')).toBe('mvog ada');
    expect(cleQuartier('Élig-Essono')).toBe('elig essono');
    expect(cleQuartier(null)).toBe('');
    expect(cleQuartier(' - ')).toBe('');
  });

  it('regroupe les fiches, garde l\'écriture la plus fréquente, compte les fiches sans position', () => {
    const clients = [
      client(U1, 'Mvog-Ada', [3.84, 11.5]),
      client(U2, 'mvog ada', null),
      client(U3, 'Mvog-Ada', [3.85, 11.5]),
      client('44444444-4444-4444-8444-444444444444', 'Ekounou', null),
      client('55555555-5555-4555-8555-555555555555', '  ', [3.8, 11.5]),
    ];
    const q = regrouperQuartiers(clients);
    expect(q.map((x) => x.libelle)).toEqual(['Ekounou', 'Mvog-Ada']);
    expect(q[1]!.ids).toEqual([U1, U2, U3]);
    expect(q[1]!.sansPosition).toBe(1);
    expect(q[0]!.sansPosition).toBe(1);
  });

  it('un quartier ne décrit la tournée que s\'il est choisi en entier', () => {
    const q = regrouperQuartiers([client(U1, 'Nsam', null), client(U2, 'Nsam', null), client(U3, 'Biyem-Assi', null)]);
    expect(quartiersEntiers(q, new Set([U1, U2, U3]))).toEqual(['Biyem-Assi', 'Nsam']);
    expect(quartiersEntiers(q, new Set([U1, U3]))).toEqual(['Biyem-Assi']);
    expect(quartiersEntiers(q, new Set())).toEqual([]);
  });
});

describe('lecture du formulaire', () => {
  it('par défaut : tous les clients actifs', () => {
    expect(lireChoix(formulaire([]))).toEqual({ perimetre: 'tous', zoneId: null, clients: [], quartiers: [], contour: null });
    // Des clients glissés dans un choix « tous » ne comptent pas.
    expect(lireChoix(formulaire([['perimetre', 'tous'], ['clients', U1]]))).toMatchObject({ perimetre: 'tous', clients: [] });
  });

  it('une zone : identifiant exigé ; l\'ancien formulaire (zone sans périmètre) marche encore', () => {
    expect(lireChoix(formulaire([['perimetre', 'zone'], ['zone_id', U1]]))).toMatchObject({ perimetre: 'zone', zoneId: U1 });
    expect(lireChoix(formulaire([['zone_id', U2]]))).toMatchObject({ perimetre: 'zone', zoneId: U2 });
    expect(lireChoix(formulaire([['perimetre', 'zone'], ['zone_id', '']]))).toEqual({ erreur: 'Choisissez la zone de la tournée.' });
    expect(lireChoix(formulaire([['perimetre', 'zone'], ['zone_id', "1' or 1=1"]]))).toHaveProperty('erreur');
  });

  it('un choix sur la carte : identifiants valides et sans doublon, quartiers sans doublon, secteur relu', () => {
    const r = lireChoix(
      formulaire([
        ['perimetre', 'choix'],
        ['clients', U1],
        ['clients', U2],
        ['clients', U1],
        ['clients', 'pas-un-uuid'],
        ['quartiers', ' Mvog-Ada '],
        ['quartiers', 'mvog ada'],
        ['quartiers', ''],
        ['quartiers', 'Nsam'],
        ['contour', JSON.stringify(CARRE)],
      ]),
    );
    expect(r).toMatchObject({ perimetre: 'choix', zoneId: null, clients: [U1, U2], quartiers: ['Mvog-Ada', 'Nsam'] });
    expect('erreur' in r ? null : r.contour?.coordinates[0]).toHaveLength(5);
  });

  it('un choix vide est refusé avec la raison ; un secteur illisible est oublié', () => {
    expect(lireChoix(formulaire([['perimetre', 'choix']]))).toEqual({
      erreur: 'Choisissez au moins un client sur la carte (tracé, quartier ou repère).',
    });
    const r = lireChoix(formulaire([['perimetre', 'choix'], ['clients', U1], ['contour', '{"type":"Point"}']]));
    expect(r).toMatchObject({ clients: [U1], contour: null });
  });

  it('cinquante quartiers au plus, quatre-vingts caractères chacun', () => {
    const champs: [string, string][] = [['perimetre', 'choix'], ['clients', U1]];
    for (let i = 0; i < 70; i++) champs.push(['quartiers', `Quartier ${i} ${'x'.repeat(100)}`]);
    const r = lireChoix(formulaire(champs));
    if ('erreur' in r) throw new Error(r.erreur);
    expect(r.quartiers).toHaveLength(50);
    expect(Math.max(...r.quartiers.map((q) => q.length))).toBeLessThanOrEqual(80);
  });

  it('tracé envoyé : JSON de [lat, lng], tout le reste ignoré', () => {
    expect(lireTrace('')).toEqual([]);
    expect(lireTrace('pas du json')).toEqual([]);
    expect(lireTrace('{"a":1}')).toEqual([]);
    expect(lireTrace('[[3.8,11.5],[1],["3",4],[3.9,11.6,0],[3.85,11.55]]')).toEqual([[3.8, 11.5], [3.85, 11.55]]);
    expect(lireTrace('['.padEnd(40001, ' ') + ']')).toEqual([]);
  });
});

describe('libellé de la tournée', () => {
  it('dit comment les clients ont été choisis', () => {
    expect(libellePerimetre({ perimetre: 'tous', zone_id: null })).toBe('Tous clients');
    // Avant la migration : pas de périmètre, la zone suffit.
    expect(libellePerimetre({ zone_id: U1 }, 'Nsam Nord')).toBe('Nsam Nord');
    expect(libellePerimetre({})).toBe('Tous clients');
    expect(libellePerimetre({ perimetre: 'zone', zone_id: null })).toBe('Zone supprimée');
    expect(libellePerimetre({ perimetre: 'choix', zone_id: null, quartiers: null })).toBe('Choix sur la carte');
    expect(libellePerimetre({ perimetre: 'choix', zone_id: null, quartiers: ['Nsam'] })).toBe('Quartier Nsam');
    expect(libellePerimetre({ perimetre: 'choix', zone_id: null, quartiers: ['A', 'B', 'C', 'D', 'E'] })).toBe('Quartiers A, B, C +2');
  });
});

// -----------------------------------------------------------------------------
// L'action serveur : un seul appel à `planifier_tournee`, avec ces paramètres
// -----------------------------------------------------------------------------
const etat = vi.hoisted(() => ({
  appels: [] as { fn: string; args: Record<string, unknown> }[],
  reponse: { data: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as unknown, error: null as null | { message: string } },
  redirigeVers: '',
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, set: () => {} }), headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    etat.redirigeVers = url;
    throw new Error('NEXT_REDIRECT');
  },
}));
vi.mock('@/lib/precollecteur/context', () => ({
  requireEntreprise: async () => ({
    entreprise: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' },
    supabase: {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        etat.appels.push({ fn, args });
        return etat.reponse;
      },
    },
  }),
}));

const { planifierTourneeAction } = await import('@/lib/precollecteur/actions');

describe('planifierTourneeAction', () => {
  beforeEach(() => {
    etat.appels = [];
    etat.redirigeVers = '';
    etat.reponse = { data: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', error: null };
  });

  it('choix sur la carte : la base reçoit clients, quartiers, secteur, équipe, puis la tournée s\'ouvre', async () => {
    const fd = formulaire([
      ['date', '2026-12-02'],
      ['perimetre', 'choix'],
      ['clients', U1],
      ['clients', U2],
      ['quartiers', 'Nsam'],
      ['contour', JSON.stringify(CARRE)],
      ['tricycle_id', U3],
      ['equipe', U2],
      ['equipe', U1],
      ['equipe', U2],
    ]);
    await expect(planifierTourneeAction({}, fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(etat.redirigeVers).toBe('/precollecteur/tournees/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(etat.appels).toHaveLength(1);
    const { fn, args } = etat.appels[0]!;
    expect(fn).toBe('planifier_tournee');
    expect(args).toMatchObject({
      p_entreprise: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      p_date: '2026-12-02',
      p_perimetre: 'choix',
      p_zone: null,
      p_clients: [U1, U2],
      p_quartiers: ['Nsam'],
      p_tricycle: U3,
      // Dans l'ordre coché, sans doublon : le premier est le responsable.
      p_equipe: [U2, U1],
      p_notes: null,
    });
    expect((args.p_contour as { type: string }).type).toBe('Polygon');
  });

  it('tous les clients, personne de coché : ni clients ni équipe envoyés (la base prend l\'équipage du tricycle)', async () => {
    await expect(planifierTourneeAction({}, formulaire([['date', '2026-12-02']]))).rejects.toThrow('NEXT_REDIRECT');
    expect(etat.appels[0]!.args).toMatchObject({ p_perimetre: 'tous', p_zone: null, p_clients: null, p_quartiers: null, p_contour: null, p_equipe: null });
  });

  it('refus de la base : la raison est montrée, sans redirection', async () => {
    etat.reponse = { data: null, error: { message: 'Référence refusée : 1 client(s) choisi(s) ne sont pas les vôtres.' } };
    const r = await planifierTourneeAction({}, formulaire([['perimetre', 'choix'], ['clients', U1]]));
    expect(r).toEqual({ error: 'Tournée non créée : Référence refusée : 1 client(s) choisi(s) ne sont pas les vôtres.' });
    expect(etat.redirigeVers).toBe('');
  });

  it('choix vide ou date invalide : refusé avant d\'appeler la base', async () => {
    expect(await planifierTourneeAction({}, formulaire([['perimetre', 'choix']]))).toHaveProperty('error');
    expect(await planifierTourneeAction({}, formulaire([['date', '02/12/2026']]))).toEqual({ error: 'Date de la tournée invalide.' });
    expect(etat.appels).toHaveLength(0);
  });
});
