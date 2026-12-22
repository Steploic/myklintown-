/**
 * Paiement direct au précollecteur (migration 20261217000037), sans réseau ni
 * base : testé à part (tests/unit/paiement-direct.test.ts).
 *
 * L'abonné paie son précollecteur sur le code marchand ou le numéro Mobile
 * Money de celui-ci. L'application prépare le code USSD, puis garde la preuve
 * (l'identifiant de transaction du SMS) ; l'argent ne passe pas par MyKlinTown.
 *
 * Codes relevés le 17/12/2026 sur les pages officielles :
 *   - MTN, paiement marchand MoMo Pay : *126*4*CODE*MONTANT# (code à 6 chiffres)
 *     https://mtn.cm/helppersonal/momo-bills-payment/
 *   - Orange, OM Asso : #150*11#, puis le menu demande le code et le montant
 *     https://orangemoney.orange.cm/fr/om-asso.html
 * Vers un simple numéro, aucun code direct n'est publié : on ouvre le menu de
 * l'opérateur (*126# ou #150#) et on affiche le numéro et le montant.
 *
 * L'iPhone ne compose pas un lien `tel:` qui contient * ou # (documentation
 * d'Apple) : le code est donc toujours affiché, avec un bouton « Copier ».
 */

export type Operateur = 'mtn' | 'orange';
export type TypeMoyen = 'code_marchand' | 'numero';
export type MethodeMobile = 'mtn_momo' | 'orange_money';

export interface MoyenEncaissement {
  operateur: Operateur;
  type: TypeMoyen;
  valeur: string;
  titulaire: string;
}

export const OPERATEURS: Record<Operateur, { label: string; court: string; methode: MethodeMobile; menu: string }> = {
  mtn: { label: 'MTN Mobile Money', court: 'MTN MoMo', methode: 'mtn_momo', menu: '*126#' },
  orange: { label: 'Orange Money', court: 'Orange Money', methode: 'orange_money', menu: '#150#' },
};

export const TYPES_MOYEN: Record<TypeMoyen, string> = {
  code_marchand: 'Code marchand',
  numero: 'Numéro Mobile Money',
};

/**
 * Le choix « Code marchand / Numéro » contredit la saisie : message à afficher,
 * sinon null. La base accepte un code marchand Orange de 4 à 12 chiffres, donc
 * aussi un numéro de téléphone : l'abonné serait envoyé vers #150*11# avec un
 * numéro. Or Orange donne un code à part (« génération automatique du code
 * marchand sur le même MSISDN », page officielle relevée le 22/12/2026 :
 * https://orangemoney.orange.cm/fr/om-partenaires/partenaire-small-business.html).
 */
export function erreurChoixMoyen(type: string, valeur: string): string | null {
  const chiffres = valeur.replace(/\D/g, '');
  if (type === 'code_marchand' && /^(237)?6\d{8}$/.test(chiffres)) {
    return 'C’est un numéro de téléphone : choisissez « Numéro Mobile Money ». Le code marchand est un autre code, donné par l’opérateur.';
  }
  if (type === 'numero' && /^\d{4,8}$/.test(chiffres)) {
    return 'Un numéro compte 9 chiffres et commence par 6. Si c’est un code marchand, choisissez « Code marchand ».';
  }
  return null;
}

/** Ordre d'affichage : MTN puis Orange. */
export function moyensTries(moyens: MoyenEncaissement[]): MoyenEncaissement[] {
  return [...moyens].sort((a, b) => (a.operateur === b.operateur ? 0 : a.operateur === 'mtn' ? -1 : 1));
}

/** « 677123456 » → « 677 12 34 56 » (affichage seulement). */
export function numeroLisible(n: string): string {
  return /^\d{9}$/.test(n) ? `${n.slice(0, 3)} ${n.slice(3, 5)} ${n.slice(5, 7)} ${n.slice(7)}` : n;
}

/** Lien qui ouvre le clavier du téléphone avec le code : le # s'écrit %23. */
export function lienTel(code: string): string {
  return `tel:${code.replace(/#/g, '%23')}`;
}

export interface Instructions {
  /** Code à composer, affiché et copiable. */
  code: string;
  /** Lien `tel:` du code. */
  lien: string;
  /** Le code porte déjà le destinataire et le montant (il reste à valider). */
  complet: boolean;
  /** Ce que l'abonné fait ou saisit dans le menu, dans l'ordre. */
  etapes: string[];
}

/** Comment payer `montant` FCFA à ce moyen d'encaissement. */
export function instructionsPaiement(m: MoyenEncaissement, montant: number): Instructions {
  const somme = `${Math.max(0, Math.round(montant))}`;
  const verifier = `Vérifiez que le bénéficiaire est « ${m.titulaire} », puis validez avec votre code secret.`;
  if (m.operateur === 'mtn' && m.type === 'code_marchand') {
    const code = `*126*4*${m.valeur}*${somme}#`;
    return { code, lien: lienTel(code), complet: true, etapes: [verifier] };
  }
  if (m.operateur === 'orange' && m.type === 'code_marchand') {
    const code = '#150*11#';
    return {
      code,
      lien: lienTel(code),
      complet: false,
      etapes: [`Code marchand : ${m.valeur}`, `Montant : ${somme} FCFA`, verifier],
    };
  }
  const code = OPERATEURS[m.operateur].menu;
  return {
    code,
    lien: lienTel(code),
    complet: false,
    etapes: ['Choisissez le transfert d’argent', `Numéro : ${numeroLisible(m.valeur)}`, `Montant : ${somme} FCFA`, verifier],
  };
}

/** Identifiant de transaction recopié du SMS : sans espaces, en majuscules (comme la base). */
export function normaliserReference(s: string | null | undefined): string {
  return (s ?? '').replace(/\s/g, '').toUpperCase();
}

/**
 * Même règle que la base : 6 à 40 caractères, lettres, chiffres, points et
 * tirets ; jamais une référence « DEMO-… » du jeu de démonstration.
 */
export function referenceValide(s: string | null | undefined): boolean {
  const r = normaliserReference(s);
  return /^[A-Z0-9][A-Z0-9.-]{5,39}$/.test(r) && !r.startsWith('DEMO-');
}

export const MESSAGE_DECLARATION =
  'Paiement déclaré. Votre précollecteur le valide dès qu’il voit l’argent arriver sur son téléphone.';
