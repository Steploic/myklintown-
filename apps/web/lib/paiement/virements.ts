import { clientService } from '@/lib/supabase-service';
import { row, rows } from '@/lib/server';
import { ErreurFournisseur, fournisseurActif, soldeNotchPay, virementsDisponibles, type Fournisseur } from './fournisseur';
import { DELAI_PREPARE_MS, referenceManuelle, type Canal, type IssueVirement, type StatutVirement } from './regles';
import { messageLisible } from '@/lib/format';

/**
 * Sorties d'argent du compte Notch Pay de MyKlinTown, côté serveur :
 * reversements aux précollecteurs, remboursements des trop-perçus.
 *
 * Les règles d'argent sont en base (migration 20261129000030) : quels paiements
 * partent, une seule fois, vers un numéro vérifié. Ici : parler au fournisseur
 * et noter ce qu'il répond. Les appelants (actions de l'équipe, tâche
 * planifiée) ont déjà vérifié QUI demande.
 *
 * Règle d'or : un virement dont on ne sait pas s'il est parti (délai dépassé,
 * erreur 5xx, réponse illisible, écriture en base impossible après l'envoi)
 * passe « à vérifier » et n'est JAMAIS renvoyé automatiquement.
 */

export const VIREMENTS_INDISPONIBLES =
  'Les virements Notch Pay ne sont pas ouverts sur ce déploiement (clé privée absente ou incompatible avec la clé publique).';
const SERVICE_INDISPONIBLE = 'Service de paiement indisponible : réessayez.';

type Admin = NonNullable<ReturnType<typeof clientService>>;

export interface Virement {
  id: string;
  reference: string;
  objet: 'reversement' | 'remboursement';
  entreprise_id: string;
  paiement_en_ligne_id: string | null;
  fournisseur: 'notchpay' | 'simulation' | 'manuel';
  canal: Canal;
  telephone: string;
  titulaire: string;
  montant_fcfa: number;
  statut: StatutVirement;
  fournisseur_reference: string | null;
  created_at: string;
}

export interface ResultatVirement {
  reference?: string;
  statut?: StatutVirement;
  montant?: number;
  /** Rien à verser (aucun paiement éligible, ou moins que le minimum). */
  rien?: boolean;
  message?: string | null;
  error?: string;
}

const COLONNES =
  'id, reference, objet, entreprise_id, paiement_en_ligne_id, fournisseur, canal, telephone, titulaire, montant_fcfa, statut, fournisseur_reference, created_at';

async function lire(admin: Admin, reference: string): Promise<{ v: Virement | null; erreur: boolean }> {
  const { data, error } = await admin.from('virements').select(COLONNES).eq('reference', reference).maybeSingle();
  return { v: row<Virement>(data), erreur: !!error };
}

/** Avance le virement en base (`maj_virement`). Renvoie le message d'erreur, ou null. */
async function noter(
  admin: Admin,
  reference: string,
  statut: Exclude<StatutVirement, 'prepare'>,
  extra: { fournisseurReference?: string | null; message?: string | null; par?: string | null } = {},
): Promise<string | null> {
  const { error } = await admin.rpc('maj_virement', {
    p_reference: reference,
    p_statut: statut,
    p_fournisseur_reference: extra.fournisseurReference ?? null,
    p_message: extra.message ?? null,
    p_par: extra.par ?? null,
  });
  return error ? error.message : null;
}

function prets(): { admin: Admin; fournisseur: Fournisseur } | { error: string } {
  const admin = clientService();
  const fournisseur = fournisseurActif();
  if (!admin) return { error: SERVICE_INDISPONIBLE };
  if (!fournisseur || !virementsDisponibles()) return { error: VIREMENTS_INDISPONIBLES };
  return { admin, fournisseur };
}

/**
 * Envoie chez le fournisseur un virement « préparé » en base, et note sa réponse.
 * Refus explicite : « échoué » (rien n'est parti ; un reversement libère ses
 * paiements). Doute : « à vérifier ».
 */
export async function envoyerVirement(admin: Admin, fournisseur: Fournisseur, id: string): Promise<ResultatVirement> {
  const { data, error } = await admin
    .from('virements')
    .select(`${COLONNES}, entreprises(nom, email)`)
    .eq('id', id)
    .maybeSingle();
  const v = row<Virement & { entreprises: { nom: string; email: string | null } | null }>(data);
  if (error || !v) return { error: 'Virement introuvable.' };
  if (v.statut !== 'prepare') return { reference: v.reference, statut: v.statut, montant: v.montant_fcfa };

  // Bénéficiaire déjà connu du fournisseur, si le numéro n'a pas changé depuis.
  let beneficiaire: string | null = null;
  if (v.objet === 'reversement') {
    const { data: c } = await admin
      .from('comptes_reversement')
      .select('canal, telephone, beneficiaire_fournisseur')
      .eq('entreprise_id', v.entreprise_id)
      .maybeSingle();
    const compte = row<{ canal: string; telephone: string; beneficiaire_fournisseur: string | null }>(c);
    if (compte && compte.canal === v.canal && compte.telephone === v.telephone) beneficiaire = compte.beneficiaire_fournisseur;
  }

  const nom = v.entreprises?.nom ?? 'MyKlinTown';
  let res: { fournisseurReference: string; statut: IssueVirement; beneficiaire?: string | null };
  try {
    res = await fournisseur.virer({
      reference: v.reference,
      montant: v.montant_fcfa,
      description: v.objet === 'reversement' ? `MyKlinTown — reversement à ${nom}` : `MyKlinTown — remboursement (${nom})`,
      canal: v.canal,
      telephone: v.telephone,
      titulaire: v.titulaire,
      email: v.objet === 'reversement' ? v.entreprises?.email : null,
      beneficiaire,
    });
  } catch (e) {
    const ambigu = !(e instanceof ErreurFournisseur) || e.ambigu;
    const message = e instanceof Error ? e.message : 'Erreur du fournisseur.';
    const statut = ambigu ? 'a_verifier' : 'echoue';
    const note = ambigu ? `Issue inconnue (${message}) : vérifiez dans le tableau de bord Notch Pay avant toute décision.` : message;
    // Si même cette note échoue, le rapprochement le passera « à vérifier » (préparé trop longtemps).
    await noter(admin, v.reference, statut, { message: note });
    // Refusé avec le bénéficiaire gardé de la dernière fois (supprimé chez Notch
    // Pay ?) : il sera recréé au prochain virement, au lieu d'échouer à chaque fois.
    if (!ambigu && beneficiaire && v.objet === 'reversement') {
      await admin
        .from('comptes_reversement')
        .update({ beneficiaire_fournisseur: null })
        .eq('entreprise_id', v.entreprise_id)
        .eq('beneficiaire_fournisseur', beneficiaire);
    }
    return { reference: v.reference, statut, montant: v.montant_fcfa, message: note, error: ambigu ? undefined : `Virement refusé : ${message}` };
  }

  if (v.objet === 'reversement' && res.beneficiaire && res.beneficiaire !== beneficiaire) {
    // Gardé seulement si le numéro est toujours celui du virement.
    await admin
      .from('comptes_reversement')
      .update({ beneficiaire_fournisseur: res.beneficiaire })
      .eq('entreprise_id', v.entreprise_id)
      .eq('telephone', v.telephone)
      .eq('canal', v.canal);
  }
  const echec = await noter(admin, v.reference, res.statut, { fournisseurReference: res.fournisseurReference });
  if (echec) {
    // L'argent est parti mais rien n'est noté : la notification de Notch Pay ou
    // le rapprochement rattraperont ; d'ici là, surtout ne rien renvoyer.
    console.error('Virement envoyé mais non noté', v.reference, echec);
    return { reference: v.reference, statut: 'prepare', montant: v.montant_fcfa, message: 'Virement envoyé ; sa confirmation sera notée sous peu.' };
  }
  return { reference: v.reference, statut: res.statut, montant: v.montant_fcfa };
}

/** Reverse au précollecteur ce qui lui est dû (paiements confirmés depuis plus du délai). */
export async function lancerReversement(entrepriseId: string, creePar: string | null): Promise<ResultatVirement> {
  const p = prets();
  if ('error' in p) return { error: p.error };
  const { data, error } = await p.admin.rpc('preparer_reversement', {
    p_entreprise: entrepriseId,
    p_fournisseur: p.fournisseur.nom,
    p_cree_par: creePar,
  });
  if (error) return { error: messageLisible(error) };
  if (!data) return { rien: true };
  return envoyerVirement(p.admin, p.fournisseur, String(data));
}

/** Rembourse au numéro qui a payé la part non imputée d'un paiement en ligne. */
export async function lancerRemboursement(paiementId: string, creePar: string | null): Promise<ResultatVirement> {
  const p = prets();
  if ('error' in p) return { error: p.error };
  const { data, error } = await p.admin.rpc('preparer_remboursement', {
    p_paiement: paiementId,
    p_fournisseur: p.fournisseur.nom,
    p_cree_par: creePar,
  });
  if (error) return { error: messageLisible(error) };
  return envoyerVirement(p.admin, p.fournisseur, String(data));
}

/**
 * Virement fait HORS de l'application (tableau de bord Notch Pay, espèces) :
 * l'équipe le note avec sa référence ; les paiements concernés ne repartiront
 * pas. Pas de minimum.
 */
export async function noterVirementManuel(
  cible: { entreprise: string } | { paiement: string },
  referenceSaisie: unknown,
  par: string,
): Promise<ResultatVirement> {
  const admin = clientService();
  if (!admin) return { error: SERVICE_INDISPONIBLE };
  const reference = referenceManuelle(referenceSaisie);
  if (!reference) return { error: 'Indiquez la référence du virement (3 à 100 caractères).' };
  const { data, error } =
    'entreprise' in cible
      ? await admin.rpc('preparer_reversement', { p_entreprise: cible.entreprise, p_fournisseur: 'manuel', p_cree_par: par })
      : await admin.rpc('preparer_remboursement', { p_paiement: cible.paiement, p_fournisseur: 'manuel', p_cree_par: par });
  if (error) return { error: messageLisible(error) };
  if (!data) return { rien: true };
  const { data: v } = await admin.from('virements').select('reference, montant_fcfa').eq('id', String(data)).maybeSingle();
  const prepare = row<{ reference: string; montant_fcfa: number }>(v);
  if (!prepare) return { error: SERVICE_INDISPONIBLE };
  const echec = await noter(admin, prepare.reference, 'reussi', { fournisseurReference: reference, par });
  if (echec) {
    // Référence déjà utilisée, par exemple : on annule la note pour ne pas bloquer le suivant.
    await noter(admin, prepare.reference, 'echoue', { message: `Non noté : ${echec}`, par });
    return { error: /unique|duplicate/i.test(echec) ? 'Cette référence est déjà notée pour un autre virement.' : messageLisible(echec) };
  }
  return { reference: prepare.reference, statut: 'reussi', montant: prepare.montant_fcfa };
}

export interface EtatVirement {
  statut: StatutVirement;
  /** Vérification inachevée (base ou fournisseur injoignables) : à refaire. */
  incomplet?: boolean;
}

/**
 * Où en est ce virement chez le fournisseur ? Interroge le fournisseur tant
 * qu'il n'est pas terminé et qu'on connaît sa référence chez lui.
 */
export async function actualiserVirement(reference: string): Promise<EtatVirement | null> {
  const admin = clientService();
  if (!admin) return null;
  const { v, erreur } = await lire(admin, reference);
  if (erreur) return { statut: 'prepare', incomplet: true };
  if (!v) return null;
  if (v.statut === 'reussi' || v.statut === 'echoue' || v.fournisseur === 'manuel' || !v.fournisseur_reference) return { statut: v.statut };
  const fournisseur = fournisseurActif();
  if (!fournisseur || fournisseur.nom !== v.fournisseur || !virementsDisponibles()) return { statut: v.statut, incomplet: true };
  let issue: { statut: IssueVirement; message?: string };
  try {
    issue = await fournisseur.statutVirement(v.fournisseur_reference);
  } catch {
    return { statut: v.statut, incomplet: true };
  }
  if (issue.statut === v.statut) return { statut: v.statut };
  const echec = await noter(admin, reference, issue.statut, { message: issue.message ?? null });
  return echec ? { statut: v.statut, incomplet: true } : { statut: issue.statut };
}

/** Issue d'une notification : `a_reessayer` → réponse 500, Notch Pay la renverra. */
export type IssueNotificationVirement = 'traitee' | 'ignoree' | 'a_reessayer';

/**
 * Notification « transfer.* » de Notch Pay, déjà authentifiée (signature
 * vérifiée) : on retrouve le virement, puis on revérifie son statut à la source.
 */
export async function traiterNotificationVirement(data: Record<string, unknown>): Promise<IssueNotificationVirement> {
  const admin = clientService();
  if (!admin) return 'a_reessayer';
  const texte = (x: unknown) => (typeof x === 'string' && x ? x : null);
  const leurRef = texte(data.reference);
  const nosRefs = [texte(data.trxref), texte(data.merchant_reference)].filter((x): x is string => !!x);

  let v: Virement | null = null;
  for (const ref of nosRefs) {
    const r = await lire(admin, ref);
    if (r.erreur) return 'a_reessayer';
    if ((v = r.v)) break;
  }
  if (!v && leurRef) {
    const { data: d, error } = await admin.from('virements').select(COLONNES).eq('fournisseur_reference', leurRef).maybeSingle();
    if (error) return 'a_reessayer';
    v = row<Virement>(d);
  }
  if (!v) return 'ignoree';
  // Virement parti chez Notch Pay dont la référence n'a pas pu être notée ici : la notification l'apporte.
  if (!v.fournisseur_reference && leurRef && v.statut !== 'reussi' && v.statut !== 'echoue') {
    if (await noter(admin, v.reference, v.statut === 'prepare' ? 'envoye' : v.statut, { fournisseurReference: leurRef })) return 'a_reessayer';
  }
  const r = await actualiserVirement(v.reference);
  if (!r) return 'ignoree';
  return r.incomplet ? 'a_reessayer' : 'traitee';
}

/**
 * L'équipe tranche un virement « à vérifier » après l'avoir vu dans le tableau
 * de bord Notch Pay : reçu (avec la référence Notch Pay), ou jamais parti.
 */
export async function trancherVirement(
  reference: string,
  decision: 'reussi' | 'echoue',
  fournisseurReference: unknown,
  par: string,
): Promise<ResultatVirement> {
  const admin = clientService();
  if (!admin) return { error: SERVICE_INDISPONIBLE };
  const { v, erreur } = await lire(admin, reference);
  if (erreur || !v) return { error: 'Virement introuvable.' };
  if (v.statut !== 'a_verifier') return { error: 'Seul un virement « à vérifier » se tranche à la main.' };
  const ref = referenceManuelle(fournisseurReference);
  if (decision === 'reussi' && !ref && !v.fournisseur_reference) return { error: 'Indiquez la référence du virement chez Notch Pay.' };
  const echec = await noter(admin, reference, decision, {
    fournisseurReference: ref,
    message: decision === 'reussi' ? 'Confirmé par l’équipe dans le tableau de bord Notch Pay.' : 'Jamais parti, constaté par l’équipe dans le tableau de bord Notch Pay.',
    par,
  });
  if (echec) return { error: /unique|duplicate/i.test(echec) ? 'Cette référence Notch Pay est déjà notée pour un autre virement.' : messageLisible(echec) };
  return { reference, statut: decision, montant: v.montant_fcfa };
}

/**
 * Rapprochement (tâche planifiée quotidienne) : un virement resté « préparé »
 * plus de 10 minutes passe « à vérifier » ; ceux en cours (ou à vérifier, dont
 * on connaît la référence chez le fournisseur) des 30 derniers jours sont
 * revérifiés. `null` : virements non configurés sur ce déploiement.
 */
export async function rapprocherVirements({ jours = 30, max = 200 }: { jours?: number; max?: number } = {}): Promise<{
  verifies: number;
  termines: number;
  a_verifier: number;
  inacheves: number;
} | null> {
  const admin = clientService();
  const fournisseur = fournisseurActif();
  if (!admin || !fournisseur || !virementsDisponibles()) return null;
  const bilan = { verifies: 0, termines: 0, a_verifier: 0, inacheves: 0 };

  // Les virements notés à la main aussi : si l'écriture « reçu » a échoué (base
  // injoignable), le virement resterait « préparé » et bloquerait tout
  // reversement suivant du précollecteur (un seul en cours à la fois).
  const { data: oublies, error: e1 } = await admin
    .from('virements')
    .select('reference, fournisseur, fournisseur_reference')
    .eq('statut', 'prepare')
    .in('fournisseur', [fournisseur.nom, 'manuel'])
    .lt('created_at', new Date(Date.now() - DELAI_PREPARE_MS).toISOString())
    .limit(max);
  if (e1) throw new Error(`Rapprochement des virements : lecture impossible (${e1.message})`);
  for (const o of rows<{ reference: string; fournisseur: string; fournisseur_reference: string | null }>(oublies)) {
    const echec = await noter(admin, o.reference, 'a_verifier', {
      message: o.fournisseur === 'manuel'
        ? 'Virement fait hors de l’application, mais sa note n’a pas pu être enregistrée : tranchez-le avec sa référence.'
        : 'Préparé mais jamais confirmé envoyé : vérifiez dans le tableau de bord Notch Pay avant toute décision.',
    });
    if (echec) bilan.inacheves++;
    else bilan.a_verifier++;
  }

  const { data, error } = await admin
    .from('virements')
    .select('reference')
    .in('statut', ['envoye', 'a_verifier'])
    .eq('fournisseur', fournisseur.nom)
    .not('fournisseur_reference', 'is', null)
    .gte('created_at', new Date(Date.now() - jours * 86_400_000).toISOString())
    .order('created_at')
    .limit(max);
  if (error) throw new Error(`Rapprochement des virements : lecture impossible (${error.message})`);
  const references = rows<{ reference: string }>(data).map((x) => x.reference);
  bilan.verifies = references.length;
  for (let i = 0; i < references.length; i += 5) {
    const etats = await Promise.all(references.slice(i, i + 5).map((ref) => actualiserVirement(ref)));
    for (const e of etats) {
      if (!e || e.incomplet) bilan.inacheves++;
      else if (e.statut === 'reussi' || e.statut === 'echoue') bilan.termines++;
    }
  }
  return bilan;
}

/**
 * Reversements automatiques (tâche planifiée hebdomadaire, interrupteur
 * REVERSEMENTS_AUTOMATIQUES=1) : pour chaque précollecteur au numéro vérifié,
 * ce qui lui est dû part, s'il dépasse le minimum. S'arrête avant la limite de
 * temps de la tâche ; le reste part au passage suivant.
 */
export async function reversementsAutomatiques({ budgetMs = 45_000 }: { budgetMs?: number } = {}): Promise<{
  lances: number;
  reussis: number;
  en_cours: number;
  a_verifier: number;
  echoues: number;
  restants: number;
} | null> {
  const admin = clientService();
  if (!admin || !fournisseurActif() || !virementsDisponibles()) return null;
  const { data, error } = await admin.from('comptes_reversement').select('entreprise_id').eq('statut', 'valide').order('entreprise_id');
  if (error) throw new Error(`Reversements : lecture impossible (${error.message})`);
  const entreprises = rows<{ entreprise_id: string }>(data).map((x) => x.entreprise_id);
  const bilan = { lances: 0, reussis: 0, en_cours: 0, a_verifier: 0, echoues: 0, restants: 0 };
  const debut = Date.now();
  for (let i = 0; i < entreprises.length; i++) {
    if (Date.now() - debut > budgetMs) {
      bilan.restants = entreprises.length - i;
      break;
    }
    const r = await lancerReversement(entreprises[i]!, null);
    // Entreprise suspendue, reversement déjà en cours, rien à verser : rien ne part.
    if (r.rien || (r.error && !r.statut)) continue;
    bilan.lances++;
    if (r.statut === 'reussi') bilan.reussis++;
    else if (r.statut === 'envoye' || r.statut === 'prepare') bilan.en_cours++;
    else if (r.statut === 'a_verifier') bilan.a_verifier++;
    else if (r.statut === 'echoue') bilan.echoues++;
  }
  return bilan;
}

/** Solde du compte Notch Pay, pour l'équipe (Administration → Paiements). */
export type EtatCompteNotchPay =
  | { etat: 'ferme' }
  | { etat: 'ok'; disponible: number; enAttente: number; luA: string }
  | { etat: 'erreur'; message: string };

/**
 * Lit le solde du compte Notch Pay de MyKlinTown. `ferme` : virements non
 * ouverts sur ce déploiement (clé privée absente) ou simulation. Une erreur ne
 * casse jamais la page : elle s'affiche, et c'est justement ce qu'on veut voir
 * quand une clé est refusée.
 */
export async function etatCompteNotchPay(): Promise<EtatCompteNotchPay> {
  const fournisseur = fournisseurActif();
  if (!fournisseur || fournisseur.nom !== 'notchpay' || !virementsDisponibles()) return { etat: 'ferme' };
  try {
    const s = await soldeNotchPay();
    return { etat: 'ok', ...s, luA: new Date().toISOString() };
  } catch (e) {
    return {
      etat: 'erreur',
      message: e instanceof ErreurFournisseur ? e.message : 'Notch Pay n’a pas répondu à temps. Rechargez la page dans un instant.',
    };
  }
}
