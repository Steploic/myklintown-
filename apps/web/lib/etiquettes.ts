/**
 * Stock d'étiquettes QR génériques, imprimées à l'avance (migration
 * 20261212000036). Une étiquette du stock ne porte que son code, la bannière et
 * les contacts de MyKlinTown ; elle est rattachée à une fiche quand le foyer
 * s'inscrit.
 *
 * Deux familles de codes, qui ne se croisent pas :
 * - le code donné à une fiche à sa création : MKT- puis 8 chiffres
 *   hexadécimaux (0-9, A-F) ;
 * - le code d'une étiquette du stock : MKT- puis 8 caractères lisibles à la
 *   main, le premier jamais hexadécimal (MKT-G… à MKT-Y…).
 */
import { extraireCodeClient } from './metier';

/** Format d'un code du stock (même règle que la contrainte de la table `etiquettes`). */
export const FORMAT_CODE_STOCK = /^MKT-[GHJKMNPQRTUVWXY][ACDEFGHJKMNPQRTUVWXY34679]{7}$/;

/** Plafonds de la base : par lot, pour l'équipe MyKlinTown et pour un gérant. */
export const MAX_LOT_EQUIPE = 10_000;
export const MAX_LOT_GERANT = 5_000;
/** Étiquettes libres qu'un gérant peut garder en stock. */
export const MAX_STOCK_GERANT = 20_000;

/** Pages d'1 m² par fichier imprimé : au-delà, la planche se découpe en tranches. */
export const PAGES_PAR_TRANCHE = 20;

/** Code lu par le scanner ou saisi à la main, en majuscules, sans espaces. */
export function lireCodeEtiquette(texte: string | null | undefined): string {
  return extraireCodeClient((texte ?? '').replace(/\s+/g, ''));
}

/** Code du format du stock ? (sinon : un code de fiche, ou une saisie fausse). */
export function estCodeStock(code: string): boolean {
  return FORMAT_CODE_STOCK.test(code);
}

/**
 * Message à afficher avant même d'appeler la base, pour une saisie à reprendre ;
 * `null` si le code a la bonne forme.
 */
export function erreurCodeEtiquette(code: string): string | null {
  if (!code) return 'Scannez l’étiquette ou saisissez son code.';
  if (!code.startsWith('MKT-')) return 'Le code commence par « MKT- » : il est imprimé sous le QR.';
  if (!estCodeStock(code)) {
    return /^MKT-[0-9A-F]{8}$/.test(code)
      ? 'Ce code est celui d’une fiche, pas d’une étiquette du stock.'
      : 'Code illisible : vérifiez les 8 caractères après « MKT- ».';
  }
  return null;
}

/** Nombre d'étiquettes demandé dans un formulaire, dans les bornes de la base. */
export function lireQuantite(valeur: unknown, max: number): { quantite: number } | { error: string } {
  const n = Number(String(valeur ?? '').replace(/\s/g, ''));
  if (!Number.isInteger(n) || n < 1) return { error: 'Indiquez un nombre d’étiquettes (au moins 1).' };
  if (n > max) return { error: `${max.toLocaleString('fr-FR')} étiquettes au plus par lot.` };
  return { quantite: n };
}

export interface Tranche {
  /** Numéro de la tranche, à partir de 1. */
  numero: number;
  /** Rang de la première et de la dernière étiquette (à partir de 1). */
  de: number;
  a: number;
}

/** Découpe un lot de `total` étiquettes en tranches de `parTranche` (une planche PDF chacune). */
export function tranches(total: number, parTranche: number): Tranche[] {
  if (total <= 0 || parTranche <= 0) return [];
  const t: Tranche[] = [];
  for (let de = 1, n = 1; de <= total; de += parTranche, n++) t.push({ numero: n, de, a: Math.min(total, de + parTranche - 1) });
  return t;
}

/** La tranche demandée par l'adresse (?tranche=), ou la première. */
export function trancheDemandee(liste: Tranche[], valeur: string | undefined): Tranche | null {
  if (!liste.length) return null;
  const n = Number(valeur);
  return liste.find((t) => t.numero === n) ?? liste[0]!;
}

export interface EtatLot {
  id: string;
  numero: number;
  quantite: number;
  entreprise_id: string | null;
  libelle: string | null;
  emis_par_equipe: boolean;
  confie_le: string | null;
  created_at: string;
  libres: number;
  posees: number;
  remplacees: number;
}

/** « Lot 12 », avec son libellé s'il en a un. */
export function nomLot(l: Pick<EtatLot, 'numero' | 'libelle'>): string {
  return l.libelle ? `Lot ${l.numero} · ${l.libelle}` : `Lot ${l.numero}`;
}
