/**
 * Virements (reversements, remboursements ; migration 20261129000030), côté
 * serveur, sur une base et un fournisseur simulés. Règle d'or vérifiée ici :
 * un virement dont on ne sait pas s'il est parti passe « à vérifier » et n'est
 * jamais renvoyé ; un refus net le note « échoué ».
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fausseBase, ilYA, type FausseBase, type Ligne } from '../support/fausse-base';

const etat = vi.hoisted(() => ({
  base: null as unknown as { client: unknown },
  fournisseur: null as null | Record<string, unknown>,
  virementsOuverts: true,
}));

vi.mock('@/lib/supabase-service', () => ({
  cleServiceSupabase: () => 'cle',
  clientService: () => etat.base.client,
}));
vi.mock('@/lib/paiement/fournisseur', async (original) => ({
  ...(await original<typeof import('@/lib/paiement/fournisseur')>()),
  fournisseurActif: () => etat.fournisseur,
  virementsDisponibles: () => etat.virementsOuverts,
}));
vi.mock('@/lib/server', () => ({
  row: (d: unknown) => d ?? null,
  rows: (d: unknown) => (Array.isArray(d) ? d : []),
  parametre: async () => 0.1,
}));

const { ErreurFournisseur } = await import('@/lib/paiement/fournisseur');
const v = await import('@/lib/paiement/virements');
const { traiterNotification } = await import('@/lib/paiement/service');

const MINUTE = 60_000;
let base: FausseBase;
let virer: ReturnType<typeof vi.fn>;
let statutVirement: ReturnType<typeof vi.fn>;

function virement(extra: Ligne = {}): Ligne {
  return {
    id: 'vir-1', reference: 'MKVTEST1', objet: 'reversement', entreprise_id: 'ent-1', paiement_en_ligne_id: null,
    fournisseur: 'notchpay', canal: 'cm.orange', telephone: '+237699001122', titulaire: 'Gérant Test', montant_fcfa: 6300,
    statut: 'prepare', fournisseur_reference: null, message: null, created_at: ilYA(MINUTE),
    entreprises: { nom: 'Propreté Test', email: 'gerant@test.cm' }, ...extra,
  };
}
const ligne = (ref = 'MKVTEST1') => base.tables.virements!.find((l) => l.reference === ref)!;
const appels = (fonction: string) => base.appelsRpc.filter((a) => a.fonction === fonction).map((a) => a.args);

beforeEach(() => {
  base = fausseBase({
    virements: [],
    comptes_reversement: [{ entreprise_id: 'ent-1', canal: 'cm.orange', telephone: '+237699001122', statut: 'valide', beneficiaire_fournisseur: null }],
  });
  // Mêmes transitions que la fonction SQL maj_virement (testée à part, sur la vraie base).
  base.rpc.maj_virement = (a) => {
    const l = ligne(String(a.p_reference));
    if (!l) return { data: null, error: { message: 'Virement inconnu' } };
    if (l.statut === a.p_statut) {
      l.fournisseur_reference ??= a.p_fournisseur_reference ?? null;
      return { data: l.statut, error: null };
    }
    if (l.statut === 'reussi' || l.statut === 'echoue') return { data: null, error: { message: 'Virement déjà terminé' } };
    if (l.fournisseur === 'manuel' && a.p_statut === 'reussi' && !(l.fournisseur_reference ?? a.p_fournisseur_reference)) {
      return { data: null, error: { message: 'Indiquez la référence du virement fait hors de l’application' } };
    }
    Object.assign(l, { statut: a.p_statut, fournisseur_reference: l.fournisseur_reference ?? a.p_fournisseur_reference ?? null, message: a.p_message ?? null, termine_par: a.p_par ?? null });
    return { data: a.p_statut, error: null };
  };
  base.rpc.preparer_reversement = (a) => {
    base.tables.virements!.push(virement({ fournisseur: a.p_fournisseur }));
    return { data: 'vir-1', error: null };
  };
  etat.base = base;
  etat.virementsOuverts = true;
  virer = vi.fn(async () => ({ fournisseurReference: 'trf_1', statut: 'envoye', beneficiaire: 'rcp_1' }));
  statutVirement = vi.fn(async () => ({ statut: 'reussi' }));
  etat.fournisseur = { nom: 'notchpay', virer, statutVirement, demander: vi.fn(), statut: vi.fn() };
});

describe('reverser au précollecteur', () => {
  it('virements fermés sur ce déploiement : rien n’est préparé', async () => {
    etat.virementsOuverts = false;
    expect(await v.lancerReversement('ent-1', 'admin-1')).toEqual({ error: v.VIREMENTS_INDISPONIBLES });
    expect(base.appelsRpc).toHaveLength(0);
  });

  it('rien à reverser, ou refus de la base (numéro non vérifié…) : rien ne part', async () => {
    base.rpc.preparer_reversement = () => ({ data: null, error: null });
    expect(await v.lancerReversement('ent-1', 'admin-1')).toEqual({ rien: true });
    base.rpc.preparer_reversement = () => ({ data: null, error: { message: 'Numéro de reversement pas encore vérifié par MyKlinTown' } });
    expect(await v.lancerReversement('ent-1', 'admin-1')).toEqual({ error: 'Numéro de reversement pas encore vérifié par MyKlinTown' });
    expect(virer).not.toHaveBeenCalled();
  });

  it('envoyé : la base reçoit la référence de Notch Pay ; le bénéficiaire est gardé pour ce numéro', async () => {
    const r = await v.lancerReversement('ent-1', 'admin-1');
    expect(r).toEqual({ reference: 'MKVTEST1', statut: 'envoye', montant: 6300 });
    expect(appels('preparer_reversement')).toEqual([{ p_entreprise: 'ent-1', p_fournisseur: 'notchpay', p_cree_par: 'admin-1' }]);
    expect(virer).toHaveBeenCalledWith(expect.objectContaining({
      reference: 'MKVTEST1', montant: 6300, canal: 'cm.orange', telephone: '+237699001122', titulaire: 'Gérant Test', email: 'gerant@test.cm', beneficiaire: null,
    }));
    expect(ligne()).toMatchObject({ statut: 'envoye', fournisseur_reference: 'trf_1' });
    expect(base.tables.comptes_reversement![0]!.beneficiaire_fournisseur).toBe('rcp_1');
  });

  it('bénéficiaire connu réutilisé tant que le numéro est le même ; jamais pour un autre numéro', async () => {
    base.tables.comptes_reversement![0]!.beneficiaire_fournisseur = 'rcp_connu';
    await v.lancerReversement('ent-1', null);
    expect(virer).toHaveBeenLastCalledWith(expect.objectContaining({ beneficiaire: 'rcp_connu' }));

    // Le gérant a changé de numéro après la préparation : le virement garde l'ancien, vérifié.
    base.tables.virements = [];
    Object.assign(base.tables.comptes_reversement![0]!, { telephone: '+237677445566', beneficiaire_fournisseur: 'rcp_nouveau' });
    virer.mockResolvedValueOnce({ fournisseurReference: 'trf_2', statut: 'envoye', beneficiaire: 'rcp_ancien' });
    await v.lancerReversement('ent-1', null);
    expect(virer).toHaveBeenLastCalledWith(expect.objectContaining({ telephone: '+237699001122', beneficiaire: null }));
    expect(base.tables.comptes_reversement![0]!.beneficiaire_fournisseur).toBe('rcp_nouveau');
  });

  it('refus net de Notch Pay : « échoué » (les paiements repartiront), raison rendue', async () => {
    virer.mockRejectedValue(new ErreurFournisseur('Solde insuffisant'));
    const r = await v.lancerReversement('ent-1', null);
    expect(r).toMatchObject({ statut: 'echoue', error: 'Virement refusé : Solde insuffisant' });
    expect(ligne()).toMatchObject({ statut: 'echoue', message: 'Solde insuffisant' });
  });

  it('refus net avec le bénéficiaire gardé : oublié, pour être recréé au prochain virement', async () => {
    base.tables.comptes_reversement![0]!.beneficiaire_fournisseur = 'rcp_supprime';
    virer.mockRejectedValue(new ErreurFournisseur('Invalid beneficiary format.'));
    await v.lancerReversement('ent-1', null);
    expect(ligne()).toMatchObject({ statut: 'echoue' });
    expect(base.tables.comptes_reversement![0]!.beneficiaire_fournisseur).toBeNull();
  });

  it('doute : le bénéficiaire gardé n’est pas oublié (le virement a pu partir avec lui)', async () => {
    base.tables.comptes_reversement![0]!.beneficiaire_fournisseur = 'rcp_connu';
    virer.mockRejectedValue(new ErreurFournisseur('Notch Pay connaît déjà cette référence de virement : il est peut-être parti.', { ambigu: true }));
    await v.lancerReversement('ent-1', null);
    expect(ligne()).toMatchObject({ statut: 'a_verifier' });
    expect(base.tables.comptes_reversement![0]!.beneficiaire_fournisseur).toBe('rcp_connu');
  });

  it('doute (5xx, délai, coupure) : « à vérifier », jamais « échoué » ni renvoyé', async () => {
    for (const erreur of [new ErreurFournisseur('Notch Pay a répondu 502', { ambigu: true }), new TypeError('fetch failed'), new DOMException('timeout', 'TimeoutError')]) {
      base.tables.virements = [];
      virer.mockRejectedValueOnce(erreur);
      const r = await v.lancerReversement('ent-1', null);
      expect(r.statut).toBe('a_verifier');
      expect(r.error).toBeUndefined();
      expect(ligne().statut).toBe('a_verifier');
      expect(String(ligne().message)).toMatch(/tableau de bord Notch Pay/);
    }
    expect(virer).toHaveBeenCalledTimes(3);
  });

  it('envoyé mais la base ne peut pas le noter : on le dit, et on ne renvoie surtout pas', async () => {
    const maj = base.rpc.maj_virement!;
    base.rpc.maj_virement = () => ({ data: null, error: { message: 'base injoignable' } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await v.lancerReversement('ent-1', null);
    expect(r).toMatchObject({ statut: 'prepare', message: expect.stringMatching(/confirmation sera notée/) });
    base.rpc.maj_virement = maj;
    // Resté « préparé » en base : le rapprochement le passera « à vérifier » ; personne ne le renvoie.
    expect(ligne().statut).toBe('prepare');
    expect(virer).toHaveBeenCalledTimes(1);
  });

  it('un virement qui n’est plus « préparé » n’est jamais renvoyé', async () => {
    base.tables.virements!.push(virement({ statut: 'a_verifier' }));
    const admin = etat.base.client as Parameters<typeof v.envoyerVirement>[0];
    const r = await v.envoyerVirement(admin, etat.fournisseur as never, 'vir-1');
    expect(r.statut).toBe('a_verifier');
    expect(virer).not.toHaveBeenCalled();
  });
});

describe('virement fait hors de l’application', () => {
  it('référence exigée avant toute préparation', async () => {
    expect(await v.noterVirementManuel({ entreprise: 'ent-1' }, '  ', 'admin-1')).toEqual({ error: expect.stringMatching(/référence/) });
    expect(base.appelsRpc).toHaveLength(0);
  });

  it('noté réussi avec sa référence, par l’administrateur', async () => {
    const r = await v.noterVirementManuel({ entreprise: 'ent-1' }, ' OM-42 ', 'admin-1');
    expect(r).toEqual({ reference: 'MKVTEST1', statut: 'reussi', montant: 6300 });
    expect(appels('preparer_reversement')[0]).toMatchObject({ p_fournisseur: 'manuel' });
    expect(ligne()).toMatchObject({ statut: 'reussi', fournisseur_reference: 'OM-42', termine_par: 'admin-1' });
    expect(virer).not.toHaveBeenCalled();
  });

  it('référence refusée par la base (déjà notée) : la préparation est annulée, pour ne pas bloquer le suivant', async () => {
    base.rpc.maj_virement = (a) => {
      if (a.p_statut === 'reussi') return { data: null, error: { message: 'duplicate key value violates unique constraint "virements_fournisseur_reference_key"' } };
      Object.assign(ligne(String(a.p_reference)), { statut: a.p_statut });
      return { data: a.p_statut, error: null };
    };
    expect(await v.noterVirementManuel({ entreprise: 'ent-1' }, 'OM-42', 'admin-1')).toEqual({ error: 'Cette référence est déjà notée pour un autre virement.' });
    expect(ligne().statut).toBe('echoue');
  });
});

describe('suivi : notification, vérification, rapprochement', () => {
  it('notification « transfer.complete » : revérifiée à la source, puis notée', async () => {
    base.tables.virements!.push(virement({ statut: 'envoye', fournisseur_reference: 'trf_1' }));
    expect(await traiterNotification({ type: 'transfer.complete', data: { trxref: 'MKVTEST1', reference: 'trf_1' } })).toBe('traitee');
    expect(statutVirement).toHaveBeenCalledWith('trf_1');
    expect(ligne().statut).toBe('reussi');
  });

  it('notification : retrouvée par la référence de Notch Pay seule', async () => {
    base.tables.virements!.push(virement({ statut: 'envoye', fournisseur_reference: 'trf_1' }));
    statutVirement.mockResolvedValue({ statut: 'echoue' });
    expect(await traiterNotification({ type: 'transfer.failed', data: { reference: 'trf_1' } })).toBe('traitee');
    expect(ligne().statut).toBe('echoue');
  });

  it('virement parti dont la référence n’a pas pu être notée : la notification l’apporte', async () => {
    base.tables.virements!.push(virement({ statut: 'prepare' }));
    expect(await traiterNotification({ type: 'transfer.complete', data: { trxref: 'MKVTEST1', reference: 'trf_tard' } })).toBe('traitee');
    expect(ligne()).toMatchObject({ statut: 'reussi', fournisseur_reference: 'trf_tard' });
  });

  it('inconnue : sans objet ; base ou Notch Pay injoignables : à retenter', async () => {
    expect(await traiterNotification({ type: 'transfer.complete', data: { trxref: 'MKVINCONNU' } })).toBe('ignoree');
    base.tables.virements!.push(virement({ statut: 'envoye', fournisseur_reference: 'trf_1' }));
    base.panne = { table: 'virements', action: 'select' };
    expect(await traiterNotification({ type: 'transfer.complete', data: { trxref: 'MKVTEST1' } })).toBe('a_reessayer');
    statutVirement.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await traiterNotification({ type: 'transfer.complete', data: { trxref: 'MKVTEST1' } })).toBe('a_reessayer');
    expect(ligne().statut).toBe('envoye');
  });

  it('un virement terminé ou manuel n’est plus interrogé', async () => {
    base.tables.virements!.push(virement({ statut: 'reussi', fournisseur_reference: 'trf_1' }), virement({ reference: 'MKVMANUEL', statut: 'envoye', fournisseur: 'manuel', fournisseur_reference: 'OM-1' }));
    expect(await v.actualiserVirement('MKVTEST1')).toEqual({ statut: 'reussi' });
    expect(await v.actualiserVirement('MKVMANUEL')).toEqual({ statut: 'envoye' });
    expect(statutVirement).not.toHaveBeenCalled();
  });

  it('rapprochement : un « préparé » oublié passe « à vérifier » ; les « en cours » sont revérifiés', async () => {
    base.tables.virements!.push(
      virement({ reference: 'MKVOUBLIE', statut: 'prepare', created_at: ilYA(30 * MINUTE) }),
      virement({ reference: 'MKVRECENT', statut: 'prepare', created_at: ilYA(2 * MINUTE) }),
      virement({ reference: 'MKVENCOURS', statut: 'envoye', fournisseur_reference: 'trf_3', created_at: ilYA(60 * MINUTE) }),
      virement({ reference: 'MKVDOUTE', statut: 'a_verifier', fournisseur_reference: null, created_at: ilYA(60 * MINUTE) }),
      // Noté à la main, mais l'écriture « reçu » a échoué : il bloquerait les reversements suivants.
      virement({ reference: 'MKVMANUEL', fournisseur: 'manuel', statut: 'prepare', created_at: ilYA(30 * MINUTE) }),
    );
    expect(await v.rapprocherVirements()).toEqual({ verifies: 1, termines: 1, a_verifier: 2, inacheves: 0 });
    expect(ligne('MKVOUBLIE').statut).toBe('a_verifier');
    expect(ligne('MKVMANUEL')).toMatchObject({ statut: 'a_verifier', message: expect.stringMatching(/hors de l’application/) });
    expect(ligne('MKVRECENT').statut).toBe('prepare');
    expect(ligne('MKVENCOURS').statut).toBe('reussi');
    expect(ligne('MKVDOUTE').statut).toBe('a_verifier');
    expect(virer).not.toHaveBeenCalled();
  });

  it('rapprochement : virements fermés sur ce déploiement → null', async () => {
    etat.virementsOuverts = false;
    expect(await v.rapprocherVirements()).toBeNull();
  });
});

describe('l’équipe tranche un virement « à vérifier »', () => {
  it('reçu : la référence Notch Pay est exigée si elle manque', async () => {
    base.tables.virements!.push(virement({ statut: 'a_verifier' }));
    expect(await v.trancherVirement('MKVTEST1', 'reussi', '', 'admin-1')).toEqual({ error: 'Indiquez la référence du virement chez Notch Pay.' });
    expect(await v.trancherVirement('MKVTEST1', 'reussi', 'trf_vu', 'admin-1')).toMatchObject({ statut: 'reussi' });
    expect(ligne()).toMatchObject({ statut: 'reussi', fournisseur_reference: 'trf_vu', termine_par: 'admin-1' });
  });

  it('seul un virement « à vérifier » se tranche à la main', async () => {
    base.tables.virements!.push(virement({ statut: 'envoye', fournisseur_reference: 'trf_1' }));
    expect(await v.trancherVirement('MKVTEST1', 'echoue', null, 'admin-1')).toEqual({ error: 'Seul un virement « à vérifier » se tranche à la main.' });
    expect(ligne().statut).toBe('envoye');
  });
});

describe('reversements automatiques', () => {
  it('chaque précollecteur au numéro vérifié ; rien à verser ou refus : passé', async () => {
    base.tables.comptes_reversement!.push(
      { entreprise_id: 'ent-2', statut: 'valide' },
      { entreprise_id: 'ent-3', statut: 'a_verifier' },
    );
    base.rpc.preparer_reversement = (a) => {
      if (a.p_entreprise === 'ent-2') return { data: null, error: null };
      base.tables.virements!.push(virement());
      return { data: 'vir-1', error: null };
    };
    expect(await v.reversementsAutomatiques()).toEqual({ lances: 1, reussis: 0, en_cours: 1, a_verifier: 0, echoues: 0, restants: 0 });
    expect(appels('preparer_reversement').map((a) => a.p_entreprise)).toEqual(['ent-1', 'ent-2']);
  });

  it('temps épuisé : le reste part au passage suivant', async () => {
    base.tables.comptes_reversement!.push({ entreprise_id: 'ent-2', statut: 'valide' });
    const r = await v.reversementsAutomatiques({ budgetMs: -1 });
    expect(r).toMatchObject({ lances: 0, restants: 2 });
  });
});

describe('solde du compte Notch Pay (Administration → Paiements)', () => {
  beforeEach(() => {
    vi.stubEnv('NOTCHPAY_PUBLIC_KEY', 'pk_test.publique');
    vi.stubEnv('NOTCHPAY_PRIVATE_KEY', 'sk_test.privee');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('virements fermés ou simulation : rien n’est demandé à Notch Pay', async () => {
    const espion = vi.fn();
    vi.stubGlobal('fetch', espion);
    etat.virementsOuverts = false;
    expect(await v.etatCompteNotchPay()).toEqual({ etat: 'ferme' });
    etat.virementsOuverts = true;
    etat.fournisseur = { ...etat.fournisseur!, nom: 'simulation' };
    expect(await v.etatCompteNotchPay()).toEqual({ etat: 'ferme' });
    expect(espion).not.toHaveBeenCalled();
  });

  it('solde lu : montants et heure de lecture', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ balance: { available: 4_200, pending: 700 } }), { status: 200 })));
    expect(await v.etatCompteNotchPay()).toMatchObject({ etat: 'ok', disponible: 4_200, enAttente: 700, luA: expect.any(String) });
  });

  it('clé refusée ou Notch Pay injoignable : un message, jamais une page cassée', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'Invalid Private Key' }), { status: 406 })));
    expect(await v.etatCompteNotchPay()).toMatchObject({ etat: 'erreur', message: expect.stringMatching(/clé privée/) });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    expect(await v.etatCompteNotchPay()).toEqual({ etat: 'erreur', message: 'Notch Pay n’a pas répondu à temps. Rechargez la page dans un instant.' });
  });
});
