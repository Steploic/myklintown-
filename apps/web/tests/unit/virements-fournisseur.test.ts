/**
 * Virements Notch Pay (reversements, remboursements ; migration
 * 20261129000030), côté fournisseur : requêtes envoyées, clés exigées, et
 * surtout la distinction entre un REFUS (rien n'est parti) et un DOUTE (à
 * vérifier par un humain, jamais renvoyé).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErreurFournisseur, lireSolde, notchPay, simulation, soldeNotchPay, virementsDisponibles } from '@/lib/paiement/fournisseur';
import { referenceManuelle, statutVirementDepuisNotchPay } from '@/lib/paiement/regles';

const BASE_PROD = 'https://xglomngvjsgbwobiwfqp.supabase.co';
const BASE_TEST = 'https://projet-de-test.supabase.co';

const demande = {
  reference: 'MKVTEST1',
  montant: 6300,
  description: 'MyKlinTown — reversement à Propreté Test',
  canal: 'cm.orange' as const,
  telephone: '+237699001122',
  titulaire: 'Gérant Test',
};

type Appel = { url: string; init: RequestInit };
let appels: Appel[];
let reponses: (Response | Error)[];

const json = (status: number, corps: unknown) => new Response(JSON.stringify(corps), { status, headers: { 'content-type': 'application/json' } });
const corpsDe = (a: Appel) => JSON.parse(String(a.init.body));
const entete = (a: Appel, nom: string) => (a.init.headers as Record<string, string>)[nom];

beforeEach(() => {
  appels = [];
  reponses = [];
  vi.stubEnv('NOTCHPAY_PUBLIC_KEY', 'pk_test.publique');
  vi.stubEnv('NOTCHPAY_PRIVATE_KEY', 'sk_test.privee');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    appels.push({ url, init });
    const r = reponses.shift();
    if (!r) throw new Error('réponse non prévue');
    if (r instanceof Error) throw r;
    return r;
  }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('virements disponibles sur ce déploiement', () => {
  it('clé privée exigée, du même monde (test / réel) que la clé publique', () => {
    vi.stubEnv('PAIEMENT_SIMULATION', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE_TEST);
    expect(virementsDisponibles()).toBe(true);
    vi.stubEnv('NOTCHPAY_PRIVATE_KEY', '');
    expect(virementsDisponibles()).toBe(false);
    vi.stubEnv('NOTCHPAY_PRIVATE_KEY', 'sk.reelle');
    expect(virementsDisponibles()).toBe(false);
  });

  it('clé réelle : production seulement, avec une clé privée réelle', () => {
    vi.stubEnv('NOTCHPAY_PUBLIC_KEY', 'pk.live_x');
    vi.stubEnv('NOTCHPAY_PRIVATE_KEY', 'sk.live_y');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE_PROD);
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(virementsDisponibles()).toBe(false);
    vi.stubEnv('VERCEL_ENV', 'production');
    expect(virementsDisponibles()).toBe(true);
    vi.stubEnv('NOTCHPAY_PRIVATE_KEY', 'sk_test.y');
    expect(virementsDisponibles()).toBe(false);
  });

  it('sans paiement en ligne configuré : non', () => {
    vi.stubEnv('NOTCHPAY_PUBLIC_KEY', '');
    vi.stubEnv('PAIEMENT_SIMULATION', '');
    expect(virementsDisponibles()).toBe(false);
  });
});

describe('Notch Pay : envoyer un virement', () => {
  it('bénéficiaire puis virement, clé privée en X-Grant, référence MyKlinTown transmise', async () => {
    reponses.push(json(201, { beneficiary: { id: 'rcp_1' } }), json(201, { transfer: { reference: 'trf_1', status: 'pending' } }));
    const r = await notchPay.virer({ ...demande, email: 'gerant@test.cm' });
    expect(r).toEqual({ fournisseurReference: 'trf_1', statut: 'envoye', beneficiaire: 'rcp_1' });
    const [b, v] = appels;
    expect(b!.url).toBe('https://api.notchpay.co/recipients');
    expect(entete(b!, 'X-Grant')).toBe('sk_test.privee');
    expect(entete(b!, 'Authorization')).toBe('pk_test.publique');
    expect(corpsDe(b!)).toMatchObject({ name: 'Gérant Test', phone: '+237699001122', account_number: '+237699001122', channel: 'cm.orange', country: 'CM', email: 'gerant@test.cm' });
    expect(v!.url).toBe('https://api.notchpay.co/transfers');
    expect(entete(v!, 'X-Grant')).toBe('sk_test.privee');
    expect(corpsDe(v!)).toMatchObject({ amount: 6300, currency: 'XAF', reference: 'MKVTEST1', channel: 'cm.orange', recipient: 'rcp_1', beneficiary: 'rcp_1' });
  });

  it('bénéficiaire déjà connu : pas de nouveau bénéficiaire', async () => {
    reponses.push(json(201, { transfer: { reference: 'trf_2', status: 'complete' } }));
    const r = await notchPay.virer({ ...demande, beneficiaire: 'rcp_connu' });
    expect(r.statut).toBe('reussi');
    expect(appels).toHaveLength(1);
    expect(corpsDe(appels[0]!)).toMatchObject({ recipient: 'rcp_connu' });
  });

  it('refus de Notch Pay (4xx) : rien n’est parti, pas de doute', async () => {
    reponses.push(json(201, { beneficiary: { id: 'rcp_1' } }), json(422, { message: 'Solde insuffisant' }));
    const e = await notchPay.virer(demande).catch((x) => x);
    expect(e).toBeInstanceOf(ErreurFournisseur);
    expect(e).toMatchObject({ message: 'Solde insuffisant', ambigu: false });
  });

  it('erreur 5xx ou réponse sans référence pendant le virement : doute', async () => {
    reponses.push(json(201, { beneficiary: { id: 'rcp_1' } }), json(502, {}));
    expect(await notchPay.virer(demande).catch((x) => x)).toMatchObject({ ambigu: true });
    reponses.push(json(201, { beneficiary: { id: 'rcp_1' } }), json(200, { message: 'ok' }));
    expect(await notchPay.virer(demande).catch((x) => x)).toMatchObject({ ambigu: true });
  });

  it('coupure réseau pendant le virement : erreur ordinaire (traitée comme un doute par le service)', async () => {
    reponses.push(json(201, { beneficiary: { id: 'rcp_1' } }), new TypeError('fetch failed'));
    const e = await notchPay.virer(demande).catch((x) => x);
    expect(e).not.toBeInstanceOf(ErreurFournisseur);
  });

  it('échec du bénéficiaire, même par coupure réseau : aucun argent n’a bougé, pas de doute', async () => {
    reponses.push(new TypeError('fetch failed'));
    expect(await notchPay.virer(demande).catch((x) => x)).toMatchObject({ ambigu: false });
    reponses.push(json(200, { beneficiary: {} }));
    expect(await notchPay.virer(demande).catch((x) => x)).toMatchObject({ ambigu: false });
    expect(appels.every((a) => !a.url.endsWith('/transfers'))).toBe(true);
  });

  it('sans clé privée : refus net, aucune requête', async () => {
    vi.stubEnv('NOTCHPAY_PRIVATE_KEY', '');
    expect(await notchPay.virer({ ...demande, beneficiaire: 'rcp_1' }).catch((x) => x)).toMatchObject({ ambigu: false });
    expect(appels).toHaveLength(0);
  });

  // Réponses relevées telles quelles dans le bac à sable Notch Pay le 29/11/2026.
  it('référence déjà prise (422) : Notch Pay connaît déjà ce virement, c’est un DOUTE, jamais un échec', async () => {
    reponses.push(json(422, {
      code: '422', status: 'Unprocessable Content', message: 'The reference has already been taken.',
      errors: { reference: ['The reference has already been taken.'] },
    }));
    const e = await notchPay.virer({ ...demande, beneficiaire: 'bn.test_1' }).catch((x) => x);
    expect(e).toBeInstanceOf(ErreurFournisseur);
    expect(e).toMatchObject({ ambigu: true });
  });

  it('autre refus 422 sur le virement (champ manquant) : refus net', async () => {
    reponses.push(json(422, { message: 'The description field is required.', errors: { description: ['The description field is required.'] } }));
    expect(await notchPay.virer({ ...demande, beneficiaire: 'bn.test_1' }).catch((x) => x)).toMatchObject({ ambigu: false });
  });

  it('403 (adresse IP non déclarée chez Notch Pay) : refus net, avec la marche à suivre', async () => {
    reponses.push(json(403, { code: '403', status: 'Forbidden' }));
    const e = await notchPay.virer({ ...demande, beneficiaire: 'bn.test_1' }).catch((x) => x);
    expect(e).toMatchObject({ ambigu: false });
    expect(e.message).toMatch(/adresse IP/);
    expect(e.message).toMatch(/tableau de bord Notch Pay/);
  });

  it('réseau fermé aux virements (Orange, 422 sur le canal) : refus net, message clair', async () => {
    reponses.push(json(422, { code: '422', message: 'The selected channel is invalid.', errors: { channel: ['The selected channel is invalid.'] } }));
    const e = await notchPay.virer(demande).catch((x) => x);
    expect(e).toMatchObject({ ambigu: false });
    expect(e.message).toMatch(/ne verse pas vers Orange Money/);
    expect(appels.every((a) => !a.url.endsWith('/transfers'))).toBe(true);
  });

  it('réponses réelles du bac à sable : bénéficiaire bn.…, virement « processing » suivi par trf.…', async () => {
    reponses.push(
      json(201, { code: 201, message: 'Beneficiary created successfully', beneficiary: { id: 'bn.test_COYd2pIoFWNoqsT8' }, recipient: { id: 'bn.test_COYd2pIoFWNoqsT8' } }),
      json(201, {
        status: 'Accepted', message: 'Transfer initialized', code: 201,
        transfer: { amount: 100, amounts: { total: 100, currency: 'XAF', fee: 0 }, beneficiary: 'bn.test_COYd2pIoFWNoqsT8',
          reference: 'trf.test_Icz1r3UcRyP4g0jVcKy31YUzZhQ1JFLZ', trxref: 'MKVTEST1', merchant_reference: 'MKVTEST1', status: 'processing' },
      }),
      json(200, { status: 'OK', code: 200, transfer: { reference: 'trf.test_Icz1r3UcRyP4g0jVcKy31YUzZhQ1JFLZ', status: 'complete' } }),
    );
    const r = await notchPay.virer({ ...demande, canal: 'cm.mtn', telephone: '+237670000000' });
    expect(r).toEqual({ fournisseurReference: 'trf.test_Icz1r3UcRyP4g0jVcKy31YUzZhQ1JFLZ', statut: 'envoye', beneficiaire: 'bn.test_COYd2pIoFWNoqsT8' });
    expect(await notchPay.statutVirement(r.fournisseurReference)).toEqual({ statut: 'reussi' });
    expect(appels[2]!.url).toBe('https://api.notchpay.co/transfers/trf.test_Icz1r3UcRyP4g0jVcKy31YUzZhQ1JFLZ');
    expect(statutVirementDepuisNotchPay('failed')).toBe('echoue');
  });

  it('statut d’un virement : GET /transfers/{référence}, clé privée', async () => {
    reponses.push(json(200, { transfer: { reference: 'trf_1', status: 'sent' } }));
    expect(await notchPay.statutVirement('trf_1')).toEqual({ statut: 'envoye' });
    expect(appels[0]!.url).toBe('https://api.notchpay.co/transfers/trf_1');
    expect(entete(appels[0]!, 'X-Grant')).toBe('sk_test.privee');
  });
});

describe('statuts et saisies', () => {
  it('seul « complete » vaut reçu ; un statut inconnu reste en cours (jamais échoué par défaut)', () => {
    for (const s of ['complete', 'COMPLETED', 'success']) expect(statutVirementDepuisNotchPay(s)).toBe('reussi');
    for (const s of ['failed', 'rejected', 'expired', 'canceled', 'cancelled']) expect(statutVirementDepuisNotchPay(s)).toBe('echoue');
    for (const s of ['pending', 'sent', 'processing', 'nouveau', '', null, undefined]) expect(statutVirementDepuisNotchPay(s)).toBe('envoye');
  });

  it('référence d’un virement fait hors de l’application', () => {
    expect(referenceManuelle('  OM-123  ')).toBe('OM-123');
    for (const v of ['', '  ', 'ab', null, undefined, 'x'.repeat(101)]) expect(referenceManuelle(v)).toBeNull();
  });

  it('simulation : réussi, refusé, sans réponse, en cours selon la fin du numéro', async () => {
    expect((await simulation.virer({ ...demande, telephone: '+237677000555' })).statut).toBe('reussi');
    expect(await simulation.virer({ ...demande, telephone: '+237677000002' }).catch((x) => x)).toMatchObject({ ambigu: false });
    expect(await simulation.virer({ ...demande, telephone: '+237677000003' }).catch((x) => x)).toMatchObject({ ambigu: true });
    expect((await simulation.virer({ ...demande, telephone: '+237677000004' })).statut).toBe('envoye');
  });
});

// Solde du compte (Administration → Paiements). Réponses relevées en sandbox le 29/11/2026.
describe('Notch Pay : solde du compte', () => {
  it('lit la forme de la sandbox, celle de la documentation, et un solde négatif', () => {
    expect(lireSolde({ reserved: 0, total: -500, pending: 0, credit: 0, available: -500, currency: 'XAF', environment: 'sandbox' }))
      .toEqual({ disponible: -500, enAttente: 0 });
    expect(lireSolde({ available: { XAF: 1_000_000, NGN: 5 }, pending: { XAF: 50_000 } })).toEqual({ disponible: 1_000_000, enAttente: 50_000 });
    expect(lireSolde({ available: '2500', pending: '100' })).toEqual({ disponible: 2500, enAttente: 100 });
    expect(lireSolde({ pending: 10 })).toBeNull();
    expect(lireSolde(null)).toBeNull();
  });

  it('GET /balance avec la clé privée en X-Grant, délai court', async () => {
    reponses.push(json(200, { code: 200, message: 'Balance retrieved', balance: { available: 12_500, pending: 3_500, currency: 'XAF' } }));
    expect(await soldeNotchPay()).toEqual({ disponible: 12_500, enAttente: 3_500 });
    expect(appels[0]!.url).toBe('https://api.notchpay.co/balance');
    expect(appels[0]!.init.method).toBe('GET');
    expect(entete(appels[0]!, 'X-Grant')).toBe('sk_test.privee');
    expect(entete(appels[0]!, 'Authorization')).toBe('pk_test.publique');
  });

  it('clé refusée : dit laquelle (401 clé publique, 406 clé privée, 403 adresse IP)', async () => {
    reponses.push(json(401, { code: '401', status: 'Unauthorized', message: 'Invalid API credentials' }));
    expect((await soldeNotchPay().catch((e) => e)).message).toMatch(/401, clé publique \(NOTCHPAY_PUBLIC_KEY\) refusée/);
    reponses.push(json(406, { code: '402', status: 'Not Acceptable', message: 'Invalid Private Key' }));
    expect((await soldeNotchPay().catch((e) => e)).message).toMatch(/406, clé privée \(NOTCHPAY_PRIVATE_KEY\) refusée/);
    reponses.push(json(403, { code: '403', status: 'Forbidden' }));
    expect((await soldeNotchPay().catch((e) => e)).message).toMatch(/403, accès refusé : adresse IP/);
  });

  it('réponse illisible ou erreur du serveur : erreur explicite, jamais un solde inventé', async () => {
    reponses.push(json(200, { code: 200, balance: {} }));
    expect(await soldeNotchPay().catch((e) => e)).toBeInstanceOf(ErreurFournisseur);
    reponses.push(json(502, {}));
    expect((await soldeNotchPay().catch((e) => e)).message).toBe('Notch Pay a répondu 502');
  });
});
