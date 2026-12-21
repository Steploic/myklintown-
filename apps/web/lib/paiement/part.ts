/**
 * Part de MyKlinTown (migration 20261221000038), sans réseau ni base : testé
 * à part (tests/unit/part-myklintown.test.ts).
 *
 * L'abonné paie son précollecteur directement ; le précollecteur verse ensuite
 * à MyKlinTown sa part (10 % de chaque paiement validé, espèces comprises,
 * depuis le 17/12/2026), chaque semaine. La base calcule le dû, le versé et le
 * retard (`parts_myklintown()`) ; ce module ne fait que l'afficher.
 */

export interface SoldePart {
  entreprise_id: string;
  nom: string;
  du_fcfa: number;
  verse_fcfa: number;
  en_attente_fcfa: number;
  reste_fcfa: number;
  plus_ancienne_part: string | null;
  jours_retard: number;
  delai_jours: number;
}

export type StatutVersement = 'declare' | 'confirme' | 'rejete';

export const STATUTS_VERSEMENT: Record<StatutVersement, { label: string; chip: string }> = {
  declare: { label: 'À confirmer par MyKlinTown', chip: 'chip-relance' },
  confirme: { label: 'Reçu par MyKlinTown', chip: 'chip-ok' },
  rejete: { label: 'Rejeté', chip: 'chip-stop' },
};

export const METHODES_VERSEMENT: Record<string, string> = {
  mtn_momo: 'MTN Mobile Money',
  orange_money: 'Orange Money',
  especes: 'Espèces',
  virement: 'Virement',
};

const n = (x: unknown) => {
  const v = Number(x ?? 0);
  return Number.isFinite(v) ? v : 0;
};

/** Ligne de la base → nombres (PostgREST peut renvoyer les grands entiers en texte). */
export function soldePart(l: Partial<SoldePart> & { entreprise_id: string; nom?: string }): SoldePart {
  return {
    entreprise_id: l.entreprise_id,
    nom: l.nom ?? '',
    du_fcfa: n(l.du_fcfa),
    verse_fcfa: n(l.verse_fcfa),
    en_attente_fcfa: n(l.en_attente_fcfa),
    reste_fcfa: n(l.reste_fcfa),
    plus_ancienne_part: l.plus_ancienne_part ?? null,
    jours_retard: n(l.jours_retard),
    delai_jours: n(l.delai_jours) || 7,
  };
}

/** Ce qu'il reste à verser, déclarations en attente déduites (jamais négatif). */
export function aVerser(s: Pick<SoldePart, 'reste_fcfa' | 'en_attente_fcfa'>): number {
  return Math.max(0, s.reste_fcfa - s.en_attente_fcfa);
}

/** « À jour », « À verser cette semaine » ou « En retard de 3 jours ». */
export function etatPart(s: Pick<SoldePart, 'reste_fcfa' | 'jours_retard'>): { label: string; chip: string } {
  if (s.reste_fcfa <= 0) return { label: 'À jour', chip: 'chip-ok' };
  if (s.jours_retard > 0) {
    return { label: `En retard de ${s.jours_retard} jour${s.jours_retard > 1 ? 's' : ''}`, chip: 'chip-stop' };
  }
  return { label: 'À verser cette semaine', chip: 'chip-relance' };
}

export const MESSAGE_VERSEMENT =
  'Versement déclaré. MyKlinTown le confirme dès que l’argent arrive sur son numéro.';
