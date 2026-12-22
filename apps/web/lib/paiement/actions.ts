'use server';

import { revalidatePath } from 'next/cache';
import { redirigerAvecErreur } from '@/lib/erreur-flash';
import { redirect } from 'next/navigation';
import { getSupabase, row, rpc, utilisateurCourant } from '@/lib/server';
import { clientService } from '@/lib/supabase-service';
import { actualiserPaiement, demarrerPaiement, PAIEMENT_INDISPONIBLE, paiementEnLigneDisponible } from './service';
import { DOSSIER_A_VALIDER, precollecteurVerifie, type Canal, type StatutPaiementEnLigne } from './regles';
import { erreurChoixMoyen, MESSAGE_DECLARATION } from './direct';
import type { ActionState } from '@/lib/types';
import { messageLisible } from '@/lib/format';

export interface ResultatDemande {
  reference?: string;
  montant?: number;
  error?: string;
}

/**
 * Chaque usage vérifie d'abord QUI paie, avec la session de l'utilisateur
 * (sécurité par ligne) ; le déroulé du paiement est commun (service.ts).
 */

/** Le ménage règle sa facture depuis son espace. */
export async function payerFactureAction(factureId: string, canal: Canal, telephone: string): Promise<ResultatDemande> {
  const supabase = await getSupabase();
  const user = await utilisateurCourant(supabase);
  if (!user) return { error: 'Session expirée : reconnectez-vous.' };
  const { data } = await supabase.from('factures').select('id, clients!inner(user_id)').eq('id', factureId).maybeSingle();
  const f = row<{ id: string; clients: { user_id: string | null } }>(data);
  if (!f || f.clients.user_id !== user.id) return { error: 'Facture introuvable.' };
  return demarrerPaiement({ factureId, canal, telephone, origine: 'menage', initiePar: user.id });
}

/** Lien de paiement reçu par WhatsApp : payable sans compte. */
export async function payerParLienAction(jeton: string, canal: Canal, telephone: string): Promise<ResultatDemande> {
  const admin = clientService();
  if (!admin) return { error: PAIEMENT_INDISPONIBLE };
  const { data } = await admin.from('liens_paiement').select('facture_id, expire_at').eq('jeton', jeton).maybeSingle();
  const lien = row<{ facture_id: string; expire_at: string }>(data);
  if (!lien || new Date(lien.expire_at) < new Date()) return { error: 'Ce lien de paiement a expiré : demandez-en un nouveau à votre précollecteur.' };
  return demarrerPaiement({ factureId: lien.facture_id, canal, telephone, origine: 'lien', initiePar: null });
}

/** Pendant la tournée : demande de paiement sur le téléphone du ménage (gérant ou employé). */
export async function demanderPaiementTourneeAction(clientId: string, canal: Canal, telephone: string): Promise<ResultatDemande> {
  const supabase = await getSupabase();
  const user = await utilisateurCourant(supabase);
  if (!user) return { error: 'Session expirée : reconnectez-vous.' };
  const { data: m } = await supabase.from('entreprise_membres').select('entreprise_id').eq('user_id', user.id).order('created_at').limit(1).maybeSingle();
  const entreprise = row<{ entreprise_id: string }>(m)?.entreprise_id;
  if (!entreprise) return { error: 'Réservé à l’équipe du précollecteur.' };
  const { data } = await supabase
    .from('factures')
    .select('id')
    .eq('client_id', clientId)
    .eq('entreprise_id', entreprise)
    .eq('statut', 'emise')
    .order('echeance')
    .limit(1)
    .maybeSingle();
  const f = row<{ id: string }>(data);
  if (!f) return { error: 'Aucune facture à régler pour ce client.' };
  return demarrerPaiement({ factureId: f.id, canal, telephone, origine: 'tournee', initiePar: user.id });
}

/**
 * Où en est le paiement ? (la référence, aléatoire, n'est connue que de celui qui l'a lancé)
 *
 * Ne revalide rien : une revalidation redessine la page courante dans la réponse
 * même, où la facture désormais payée n'a plus son bloc de paiement — la
 * confirmation « Paiement reçu » disparaissait avant d'apparaître. La mise à
 * jour passe par `rafraichirApresPaiementAction`, une fois la confirmation lue.
 */
export async function statutPaiementAction(reference: string): Promise<{ statut: StatutPaiementEnLigne; message: string | null }> {
  // Action publique : le fournisseur n'est interrogé que toutes les 2 s au plus pour un même paiement.
  const r = await actualiserPaiement(reference, { limiter: true });
  return r ? { statut: r.statut, message: r.message } : { statut: 'echoue', message: 'Paiement introuvable.' };
}

// -----------------------------------------------------------------------------
// Paiement direct au précollecteur (migration 20261217000037) : l'abonné paie
// sur le code marchand ou le numéro du précollecteur, puis déclare « J'ai payé »
// avec l'identifiant du SMS. Le gérant valide quand l'argent est arrivé.
// -----------------------------------------------------------------------------

export interface ResultatDeclaration {
  ok?: string;
  error?: string;
}

/**
 * « J'ai payé » depuis l'espace de l'abonné (sa facture seulement : contrôlé par la base).
 *
 * Ne revalide rien, comme `statutPaiementAction` : une revalidation redessine la
 * page courante dans la réponse même, où la facture sans reste à payer n'a plus
 * son bloc de paiement ; la confirmation disparaissait avant d'être lue (test
 * navigateur instable du 21/12/2026). La mise à jour passe par
 * `rafraichirApresPaiementAction`, une fois la confirmation affichée.
 */
export async function declarerPaiementAction(
  factureId: string,
  methode: string,
  reference: string,
  montant: number,
): Promise<ResultatDeclaration> {
  const supabase = await getSupabase();
  const user = await utilisateurCourant(supabase);
  if (!user) return { error: 'Session expirée : reconnectez-vous.' };
  const { error } = await rpc(supabase, 'declarer_paiement', {
    p_facture: factureId,
    p_methode: methode,
    p_reference: reference,
    p_montant: Math.round(montant),
  });
  if (error) return { error: messageLisible(error) };
  return { ok: MESSAGE_DECLARATION };
}

/** « J'ai payé » depuis le lien de paiement envoyé par WhatsApp, sans compte : le jeton désigne la facture (même remarque). */
export async function declarerPaiementParLienAction(
  jeton: string,
  methode: string,
  reference: string,
  montant: number,
): Promise<ResultatDeclaration> {
  const admin = clientService();
  if (!admin) return { error: 'Service momentanément indisponible : réessayez plus tard.' };
  const { error } = await rpc(admin, 'declarer_paiement_par_lien', {
    p_jeton: jeton,
    p_methode: methode,
    p_reference: reference,
    p_montant: Math.round(montant),
  });
  if (error) return { error: messageLisible(error) };
  return { ok: MESSAGE_DECLARATION };
}

const PAGE_MOYENS = '/precollecteur/moyens-paiement';

/** Le gérant fixe (ou remplace) son code marchand ou son numéro, pour un opérateur. */
export async function definirMoyenEncaissementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const type = String(fd.get('type') ?? '');
  const valeur = String(fd.get('valeur') ?? '');
  const erreurChoix = erreurChoixMoyen(type, valeur);
  if (erreurChoix) return { error: erreurChoix };
  const supabase = await getSupabase();
  const { error } = await rpc(supabase, 'definir_moyen_encaissement', {
    p_operateur: String(fd.get('operateur') ?? ''),
    p_type: type,
    p_valeur: valeur,
    p_titulaire: String(fd.get('titulaire') ?? ''),
  });
  if (error) return { error: messageLisible(error) };
  revalidatePath(PAGE_MOYENS);
  revalidatePath('/citoyen', 'layout');
  return { ok: 'Enregistré : vos abonnés voient ce moyen de paiement sur leurs factures.' };
}

/** Le gérant retire le moyen d'un opérateur. */
export async function retirerMoyenEncaissementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const supabase = await getSupabase();
  const { error } = await rpc(supabase, 'retirer_moyen_encaissement', { p_operateur: String(fd.get('operateur') ?? '') });
  if (error) return { error: messageLisible(error) };
  revalidatePath(PAGE_MOYENS);
  revalidatePath('/citoyen', 'layout');
  return { ok: 'Retiré.' };
}

/** Après un paiement réussi : espaces du ménage, du précollecteur et de l'employé à jour (page courante comprise). */
export async function rafraichirApresPaiementAction() {
  revalidatePath('/citoyen', 'layout');
  revalidatePath('/precollecteur', 'layout');
  revalidatePath('/employe', 'layout');
}

/** Le gérant (ou un employé) crée le lien de paiement d'une facture, à envoyer par WhatsApp. */
export async function creerLienPaiementAction(fd: FormData) {
  const supabase = await getSupabase();
  const factureId = String(fd.get('facture_id'));
  const clientId = String(fd.get('client_id'));
  const { data, error } = await rpc(supabase, 'creer_lien_paiement', { p_facture: factureId });
  if (error) return redirigerAvecErreur(`/precollecteur/clients/${clientId}`, messageLisible(error));
  redirect(`/precollecteur/clients/${clientId}?lien=${data as string}&facture=${factureId}`);
}

// -----------------------------------------------------------------------------
// Ouverture du paiement en ligne pour une entreprise : MyKlinTown encaisse sur
// son compte Notch Pay, puis reverse au précollecteur.
// -----------------------------------------------------------------------------

const PAGE_PAIEMENT = '/precollecteur/paiement-en-ligne';

async function gerantConnecte() {
  const supabase = await getSupabase();
  const user = await utilisateurCourant(supabase);
  if (!user) redirect(`/login?next=${PAGE_PAIEMENT}`);
  const { data } = await supabase
    .from('entreprise_membres')
    .select('entreprise_id, role_membre, entreprises(id, dossier_statut, statut)')
    .eq('user_id', user.id)
    // Même entreprise que celle affichée (lib/precollecteur/context.ts).
    .order('created_at')
    .limit(1)
    .maybeSingle();
  const m = row<{ role_membre: string; entreprises: { id: string; dossier_statut: string; statut: string } | null }>(data);
  if (!m?.entreprises || m.role_membre !== 'gerant') redirect('/precollecteur');
  return m.entreprises;
}

/** Statut modifiable par le serveur seulement (déclencheur de la migration 0008) : passe par le client service. */
async function changerStatutPaiement(statut: 'actif' | 'inactif') {
  const ent = await gerantConnecte();
  // Fermer reste toujours possible ; ouvrir exige un dossier validé par MyKlinTown
  // et une entreprise non suspendue (revue du 10/11/2026 : un clic suffisait).
  if (statut === 'actif' && !precollecteurVerifie(ent)) return redirigerAvecErreur(PAGE_PAIEMENT, DOSSIER_A_VALIDER);
  const admin = clientService();
  // Fermer ne dépend pas du fournisseur : un gérant doit pouvoir fermer pendant une panne ou après le retrait des clés.
  if (!admin || (statut === 'actif' && !paiementEnLigneDisponible())) return redirigerAvecErreur(PAGE_PAIEMENT, PAIEMENT_INDISPONIBLE);
  const { error } = await admin
    .from('entreprises')
    .update({ paiement_statut: statut, paiement_maj_at: new Date().toISOString() })
    .eq('id', ent.id);
  if (error) return redirigerAvecErreur(PAGE_PAIEMENT, 'Le changement n’a pas pu être enregistré. Réessayez.');
  revalidatePath('/precollecteur', 'layout');
  redirect(PAGE_PAIEMENT);
}

/** Le gérant ouvre le paiement Mobile Money à ses clients. */
export async function activerPaiementEnLigneAction() {
  await changerStatutPaiement('actif');
}

/** Le gérant le referme (les paiements déjà lancés suivent leur cours). */
export async function desactiverPaiementEnLigneAction() {
  await changerStatutPaiement('inactif');
}

// -----------------------------------------------------------------------------
// Numéro de reversement du précollecteur (migration 20261129000030)
// -----------------------------------------------------------------------------

/**
 * Le gérant déclare (ou change) le numéro Mobile Money où il reçoit ses
 * reversements. La base le remet « à vérifier » : l'équipe MyKlinTown appelle
 * le gérant avant le premier virement vers ce numéro.
 */
export async function declarerCompteReversementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const supabase = await getSupabase();
  const { data, error } = await rpc(supabase, 'declarer_compte_reversement', {
    p_canal: String(fd.get('canal') ?? ''),
    p_telephone: String(fd.get('telephone') ?? ''),
    p_titulaire: String(fd.get('titulaire') ?? ''),
  });
  if (error) return { error: messageLisible(error) };
  revalidatePath(PAGE_PAIEMENT);
  return {
    ok: data === 'valide'
      ? 'Numéro inchangé : il reste vérifié.'
      : 'Numéro enregistré. L’équipe MyKlinTown vous appelle pour le vérifier avant votre premier reversement.',
  };
}
