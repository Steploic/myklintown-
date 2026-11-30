import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  statutDepuisNotchPay,
  statutSimule,
  statutVirementDepuisNotchPay,
  type Canal,
  type IssueVirement,
  type StatutPaiementEnLigne,
} from './regles';

/**
 * Fournisseur de paiement : Notch Pay en vrai, ou une simulation pour le
 * développement et les tests (jamais en production).
 *
 * Variables d'environnement (serveur uniquement, jamais NEXT_PUBLIC_) :
 *   NOTCHPAY_PUBLIC_KEY   clé publique (pk_…) — initialiser et suivre un paiement
 *   NOTCHPAY_PRIVATE_KEY  clé privée (sk_…) — en-tête X-Grant : virements (reversements, remboursements)
 *   NOTCHPAY_WEBHOOK_HASH clé de signature des notifications
 *   PAIEMENT_SIMULATION=1 mode simulation (poste local seulement, ignoré sur Vercel)
 *
 * L'argent est encaissé sur le compte Notch Pay de MyKlinTown : Notch Pay a
 * supprimé les comptes connectés (`/accounts` répond 410 « X-Sync and
 * sub-accounts are no longer supported », constaté en sandbox le 26/10/2026).
 */

export interface DemandePaiement {
  reference: string;
  montant: number;
  description: string;
  client: { nom: string; email?: string | null };
  canal: Canal;
  telephone: string;
}

/** Sortie d'argent : reversement au précollecteur, ou remboursement d'un trop-perçu au payeur. */
export interface DemandeVirement {
  reference: string;
  montant: number;
  description: string;
  canal: Canal;
  telephone: string;
  titulaire: string;
  email?: string | null;
  /** Bénéficiaire déjà enregistré chez le fournisseur pour ce numéro (évite d'en recréer un). */
  beneficiaire?: string | null;
}

export interface ResultatVirement {
  fournisseurReference: string;
  statut: IssueVirement;
  /** Bénéficiaire utilisé (à garder pour le prochain virement vers le même numéro). */
  beneficiaire?: string | null;
  message?: string;
}

export interface Fournisseur {
  nom: 'notchpay' | 'simulation';
  /** Crée le paiement chez le fournisseur puis l'envoie sur le téléphone du payeur. */
  demander(d: DemandePaiement): Promise<{ fournisseurReference: string }>;
  statut(fournisseurReference: string, ctx: { telephone: string; creeLe: string }): Promise<{ statut: StatutPaiementEnLigne; message?: string }>;
  /**
   * Envoie de l'argent vers un numéro Mobile Money. Lève `ErreurFournisseur` :
   * `ambigu: false` quand le fournisseur a REFUSÉ (rien n'est parti), `ambigu:
   * true` (ou toute autre erreur : réseau, délai) quand on ne sait pas.
   */
  virer(d: DemandeVirement): Promise<ResultatVirement>;
  statutVirement(fournisseurReference: string): Promise<{ statut: IssueVirement; message?: string }>;
}

const API = 'https://api.notchpay.co';

/**
 * Erreur du fournisseur. `ambigu` : impossible de savoir si l'opération a eu
 * lieu (erreur 5xx, délai dépassé, réponse illisible) — pour un virement, on ne
 * le relance JAMAIS automatiquement : un humain vérifie chez Notch Pay.
 */
class ErreurFournisseur extends Error {
  readonly ambigu: boolean;
  /** Code HTTP de la réponse de Notch Pay, s'il y en a eu une. */
  readonly statutHttp?: number;
  constructor(message: string, { ambigu = false, statutHttp }: { ambigu?: boolean; statutHttp?: number } = {}) {
    super(message);
    this.ambigu = ambigu;
    this.statutHttp = statutHttp;
  }
}

async function appel(chemin: string, init: { method: 'GET' | 'POST'; body?: unknown; prive?: boolean; delaiMs?: number }) {
  const pk = process.env.NOTCHPAY_PUBLIC_KEY!;
  const entetes: Record<string, string> = { Authorization: pk, Accept: 'application/json' };
  if (init.body !== undefined) entetes['Content-Type'] = 'application/json';
  if (init.prive) {
    if (!process.env.NOTCHPAY_PRIVATE_KEY) throw new ErreurFournisseur('Clé privée Notch Pay absente : virements impossibles.');
    entetes['X-Grant'] = process.env.NOTCHPAY_PRIVATE_KEY;
  }
  const r = await fetch(`${API}${chemin}`, {
    method: init.method,
    headers: entetes,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(init.delaiMs ?? 25_000),
    cache: 'no-store',
  });
  const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) {
    const message = typeof json.message === 'string' ? json.message : `Notch Pay a répondu ${r.status}`;
    // Référence déjà prise (422, vérifié en sandbox le 29/11/2026) : Notch Pay
    // connaît DÉJÀ ce virement, qui a pu partir. Surtout pas « échoué », ce qui
    // libérerait ses paiements pour un second virement.
    if (r.status === 422 && referenceDejaPrise(json)) {
      throw new ErreurFournisseur('Notch Pay connaît déjà cette référence de virement : il est peut-être parti.', { ambigu: true, statutHttp: 422 });
    }
    // Liste d'adresses IP : Notch Pay n'accepte les virements par API que depuis
    // les adresses déclarées (Settings → Developer → IPs). Rien n'est parti.
    if (r.status === 403 && init.prive) {
      throw new ErreurFournisseur(
        `Notch Pay refuse l'appel (403) : adresse IP du serveur non déclarée chez Notch Pay ? Rien n'est parti ; faites le virement depuis le tableau de bord Notch Pay, puis notez-le ici.`,
        { statutHttp: 403 },
      );
    }
    // 5xx, 408 : la demande a pu être prise en compte malgré l'erreur.
    throw new ErreurFournisseur(message, { ambigu: r.status >= 500 || r.status === 408, statutHttp: r.status });
  }
  return json;
}

export interface SoldeCompte {
  /** Utilisable tout de suite pour un virement (FCFA). */
  disponible: number;
  /** Encaissé mais pas encore disponible (FCFA). */
  enAttente: number;
}

/** Montant entier en FCFA, ou undefined. */
function montantFcfa(v: unknown): number | undefined {
  const x = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof x === 'number' && Number.isFinite(x) ? Math.round(x) : undefined;
}

/**
 * Solde renvoyé par `GET /balance`. Deux formes : celle relevée en sandbox le
 * 29/11/2026 (`{ available: 0, pending: 0, total: 0, currency: 'XAF', … }`) et
 * celle de la documentation (`{ available: { XAF: 1000 }, pending: { XAF: 0 } }`).
 */
export function lireSolde(balance: unknown): SoldeCompte | null {
  if (!balance || typeof balance !== 'object') return null;
  const b = balance as Record<string, unknown>;
  const lire = (v: unknown) => montantFcfa(v) ?? (v && typeof v === 'object' ? montantFcfa((v as Record<string, unknown>).XAF) : undefined);
  const disponible = lire(b.available);
  if (disponible === undefined) return null;
  return { disponible, enAttente: lire(b.pending) ?? 0 };
}

/**
 * Solde du compte Notch Pay de MyKlinTown (clé privée en X-Grant). C'est aussi
 * la preuve que les clés de ce déploiement sont acceptées par Notch Pay.
 */
export async function soldeNotchPay(): Promise<SoldeCompte> {
  let r: Record<string, unknown>;
  try {
    r = await appel('/balance', { method: 'GET', prive: true, delaiMs: 8_000 });
  } catch (e) {
    // Réponses relevées en sandbox le 29/11/2026 : clé publique fausse → 401
    // « Invalid API credentials » ; clé privée fausse → 406 « Invalid Private Key ».
    const cause: Record<number, string> = {
      401: 'clé publique (NOTCHPAY_PUBLIC_KEY) refusée',
      406: 'clé privée (NOTCHPAY_PRIVATE_KEY) refusée',
      403: 'accès refusé : adresse IP non déclarée chez Notch Pay ?',
    };
    if (e instanceof ErreurFournisseur && e.statutHttp && cause[e.statutHttp]) {
      throw new ErreurFournisseur(
        `Notch Pay refuse ce déploiement (${e.statutHttp}, ${cause[e.statutHttp]}). Vérifiez sur Vercel les clés du mode Live, puis redéployez.`,
        { statutHttp: e.statutHttp },
      );
    }
    throw e;
  }
  const s = lireSolde(r.balance);
  if (!s) throw new ErreurFournisseur('Réponse inattendue de Notch Pay (solde illisible).');
  return s;
}

/** Le refus porte-t-il sur une référence déjà utilisée (`errors.reference`) ? */
function referenceDejaPrise(json: Record<string, unknown>): boolean {
  const ref = (json.errors as Record<string, unknown> | undefined)?.reference;
  const textes = Array.isArray(ref) ? ref.map(String) : typeof ref === 'string' ? [ref] : [];
  return textes.some((t) => /already|taken|exist/i.test(t));
}

/** Réseau fermé aux virements chez Notch Pay (`payout: 0` dans /channels) : refus 422 sur le canal. */
function canalRefuse(e: unknown): boolean {
  return e instanceof Error && /selected channel is invalid/i.test(e.message);
}

/** Identifiant d'un bénéficiaire dans la réponse de Notch Pay (`beneficiary`, selon les versions `recipient`). */
function idBeneficiaire(json: Record<string, unknown>): string | null {
  for (const cle of ['beneficiary', 'recipient', 'data']) {
    const o = json[cle] as { id?: unknown } | undefined;
    if (o && typeof o.id === 'string' && o.id) return o.id;
  }
  return null;
}

export const notchPay: Fournisseur = {
  nom: 'notchpay',

  async demander(d) {
    const corps = {
      amount: d.montant,
      currency: 'XAF',
      customer: { name: d.client.nom, phone: d.telephone, ...(d.client.email ? { email: d.client.email } : {}) },
      description: d.description,
      reference: d.reference,
    };
    const init = await appel('/payments', { method: 'POST', body: corps });
    const trx = init.transaction as { reference?: string } | undefined;
    if (!trx?.reference) throw new ErreurFournisseur('Réponse inattendue de Notch Pay (référence absente).');
    await appel(`/payments/${encodeURIComponent(trx.reference)}`, {
      method: 'POST',
      body: { channel: d.canal, data: { phone: d.telephone } },
    });
    return { fournisseurReference: trx.reference };
  },

  async statut(ref) {
    const r = await appel(`/payments/${encodeURIComponent(ref)}`, { method: 'GET' });
    const trx = r.transaction as { status?: string } | undefined;
    return { statut: statutDepuisNotchPay(trx?.status) };
  },

  /**
   * Virement Notch Pay : un bénéficiaire (`POST /recipients`, une fois par
   * numéro), puis le virement (`POST /transfers`), en-tête X-Grant. Un refus de
   * Notch Pay (4xx) n'a fait partir aucun argent, sauf « référence déjà prise ».
   *
   * Vérifié en sandbox le 29/11/2026 (scripts/notchpay-sandbox.mjs) :
   *   • `/recipients` répond 201 avec `beneficiary.id` (bn.…) ; le même numéro
   *     renvoie le même bénéficiaire ; `account_number` est exigé ;
   *   • Orange Money est fermé aux virements (`payout: 0` dans /channels) :
   *     422 « The selected channel is invalid » ; MTN est ouvert ;
   *   • `/transfers` : 201, `transfer.status` « processing », puis « complete »
   *     ou « failed » ; `description` est exigée ; une référence déjà prise est
   *     refusée (422) ; le suivi se fait par LEUR référence (trf.…) — la nôtre
   *     répond 404 ;
   *   • `beneficiary_data` (documenté) est refusé : un bénéficiaire enregistré est nécessaire.
   */
  async virer(d) {
    let beneficiaire = d.beneficiaire ?? null;
    if (!beneficiaire) {
      try {
        const r = await appel('/recipients', {
          method: 'POST',
          prive: true,
          body: {
            name: d.titulaire,
            phone: d.telephone,
            account_number: d.telephone,
            channel: d.canal,
            country: 'CM',
            description: d.description,
            ...(d.email ? { email: d.email } : {}),
          },
        });
        beneficiaire = idBeneficiaire(r);
      } catch (e) {
        // Créer un bénéficiaire ne déplace pas d'argent : rien d'ambigu ici.
        if (canalRefuse(e)) {
          throw new ErreurFournisseur(
            `Notch Pay ne verse pas vers ${d.canal === 'cm.orange' ? 'Orange Money' : 'ce réseau'} pour l'instant : demandez un numéro MTN Mobile Money, ou versez depuis le tableau de bord Notch Pay et notez-le ici.`,
          );
        }
        throw new ErreurFournisseur(`Bénéficiaire refusé par Notch Pay : ${e instanceof Error ? e.message : 'erreur inconnue'}`);
      }
      if (!beneficiaire) throw new ErreurFournisseur('Réponse inattendue de Notch Pay (bénéficiaire sans identifiant).');
    }
    const r = await appel('/transfers', {
      method: 'POST',
      prive: true,
      body: {
        amount: d.montant,
        currency: 'XAF',
        description: d.description,
        reference: d.reference,
        channel: d.canal,
        // Le nom du champ varie entre les versions de l'API publiées : les deux désignent le même bénéficiaire.
        recipient: beneficiaire,
        beneficiary: beneficiaire,
      },
    });
    const t = r.transfer as { reference?: string; status?: string } | undefined;
    if (!t?.reference) throw new ErreurFournisseur('Réponse inattendue de Notch Pay (référence du virement absente).', { ambigu: true });
    return { fournisseurReference: t.reference, statut: statutVirementDepuisNotchPay(t.status), beneficiaire };
  },

  async statutVirement(ref) {
    const r = await appel(`/transfers/${encodeURIComponent(ref)}`, { method: 'GET', prive: true });
    const t = r.transfer as { status?: string } | undefined;
    return { statut: statutVirementDepuisNotchPay(t?.status) };
  },
};

export const simulation: Fournisseur = {
  nom: 'simulation',
  async demander(d) {
    return { fournisseurReference: `sim_${d.reference}` };
  },
  async statut(_ref, ctx) {
    return statutSimule(ctx.telephone, Date.now() - new Date(ctx.creeLe).getTime());
  },
  /** …000002 → refusé ; …000003 → sans réponse (à vérifier) ; …000004 → en cours ; sinon réussi. */
  async virer(d) {
    if (d.telephone.endsWith('000002')) throw new ErreurFournisseur('Virement refusé (simulation).');
    if (d.telephone.endsWith('000003')) throw new ErreurFournisseur('Pas de réponse (simulation).', { ambigu: true });
    return { fournisseurReference: `sim_${d.reference}`, statut: d.telephone.endsWith('000004') ? 'envoye' : 'reussi', beneficiaire: null };
  },
  async statutVirement() {
    return { statut: 'reussi' };
  },
};

/** Référence du projet Supabase de production (publique : elle figure dans son adresse). */
const REF_BASE_PRODUCTION = 'xglomngvjsgbwobiwfqp';

/**
 * Clé de TEST seulement hors de la vraie base : sinon un paiement de test
 * « réussi » réglerait une vraie facture.
 *
 * Clé RÉELLE seulement sur la vraie base, et seulement depuis le déploiement de
 * PRODUCTION (`VERCEL_ENV`) : une préversion (chaque PR, Dependabot compris)
 * vise la même base mais exécute du code non relu, comme un poste local dont le
 * .env.local vise la production. Une clé posée par erreur sur l'environnement
 * « Preview » de Vercel n'y ouvre donc rien (revue du 09/11/2026).
 */
export function cleCompatibleAvecBase(cle: string, urlSupabase: string, environnementVercel?: string): boolean {
  const cleDeTest = /^pk_test[._]/.test(cle);
  const vraieBase = urlSupabase.includes(REF_BASE_PRODUCTION);
  if (cleDeTest) return !vraieBase;
  return vraieBase && environnementVercel === 'production';
}

/** Le fournisseur en service, ou null si le paiement en ligne n'est pas configuré. */
export function fournisseurActif(): Fournisseur | null {
  const cle = process.env.NOTCHPAY_PUBLIC_KEY;
  if (cle) {
    return cleCompatibleAvecBase(cle, process.env.NEXT_PUBLIC_SUPABASE_URL ?? '', process.env.VERCEL_ENV) ? notchPay : null;
  }
  // La simulation ne s'allume jamais sur Vercel, ni en production NI sur une
  // préversion : une préversion partage la vraie base, et de faux paiements y
  // régleraient de vraies factures (audit du 11/10/2026). Poste local seulement,
  // et jamais branché sur la vraie base (`pnpm start` avec .env.local).
  const vraieBase = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').includes(REF_BASE_PRODUCTION);
  if (process.env.PAIEMENT_SIMULATION === '1' && !process.env.VERCEL && !vraieBase) return simulation;
  return null;
}

const estCleDeTest = (cle: string) => /_test[._]/.test(cle);

/**
 * Les virements sont-ils possibles sur ce déploiement ? Simulation : oui.
 * Notch Pay : clé privée posée, du même monde que la clé publique (test avec
 * test, réelle avec réelle).
 */
export function virementsDisponibles(): boolean {
  const f = fournisseurActif();
  if (!f) return false;
  if (f.nom === 'simulation') return true;
  const privee = process.env.NOTCHPAY_PRIVATE_KEY;
  const publique = process.env.NOTCHPAY_PUBLIC_KEY ?? '';
  return !!privee && estCleDeTest(privee) === estCleDeTest(publique);
}

/** Signature d'une notification Notch Pay (en-tête x-notch-signature, HMAC SHA-256 du corps brut). */
export function signatureValide(corpsBrut: string, signature: string | null, cle: string | undefined): boolean {
  if (!signature || !cle) return false;
  const attendue = createHmac('sha256', cle).update(corpsBrut).digest('hex');
  const a = Buffer.from(signature.trim().toLowerCase());
  const b = Buffer.from(attendue);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Appel d'une tâche planifiée de Vercel : en-tête « Authorization: Bearer
 * <CRON_SECRET> ». Fermé tant que CRON_SECRET n'est pas posée.
 */
export function appelPlanifieValide(autorisation: string | null, secret: string | undefined): boolean {
  if (!autorisation || !secret) return false;
  const a = Buffer.from(autorisation);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export { ErreurFournisseur };
