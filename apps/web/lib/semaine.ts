/**
 * Passages de la semaine, face à la fréquence convenue avec l'abonné
 * (`passages_semaine`) : « 1 sur 2 cette semaine », puis « Fait cette semaine ».
 *
 * La semaine va du lundi 00 h au dimanche 23 h 59, heure de Yaoundé (fuseau
 * Africa/Douala, UTC+1 toute l'année). Un passage compte le jour de son geste
 * sur le terrain (`realisee_at`), pas le jour où il était prévu : un passage
 * prévu le dimanche et fait le lundi compte pour la semaine du lundi. La base
 * compte de même (`passages_faits_semaine`, migration 20261130000034).
 */
import { ajouterJours, isoJour, jourDouala } from './format';

/** Une semaine du calendrier : du lundi au dimanche (AAAA-MM-JJ). */
export interface Semaine {
  lundi: string;
  dimanche: string;
}

/** Semaine (lundi → dimanche) qui contient ce jour du calendrier (AAAA-MM-JJ). */
export function semaineDuJour(jour: string): Semaine {
  const [a, m, j] = jour.split('-').map(Number);
  // 0 = dimanche, 1 = lundi… en UTC : un jour du calendrier n'a pas de fuseau.
  const rang = (new Date(Date.UTC(a!, m! - 1, j!)).getUTCDay() + 6) % 7;
  const lundi = ajouterJours(jour, -rang);
  return { lundi, dimanche: ajouterJours(lundi, 6) };
}

/** Semaine en cours à Yaoundé, quel que soit le fuseau de la machine (Vercel est en UTC). */
export function semaineEnCours(maintenant: Date = new Date()): Semaine {
  return semaineDuJour(isoJour(maintenant));
}

/** Cet horodatage tombe-t-il dans la semaine, heure de Yaoundé ? */
export function dansLaSemaine(horodatage: string | null | undefined, s: Semaine): boolean {
  if (!horodatage) return false;
  const jour = jourDouala(horodatage);
  return jour >= s.lundi && jour <= s.dimanche;
}

/** Passages faits dans la semaine (le jour du geste ; à défaut, le jour prévu). */
export function passagesFaitsDansLaSemaine(
  collectes: { statut: string; realisee_at: string | null; date_prevue: string }[],
  s: Semaine,
): number {
  return collectes.filter(
    (c) =>
      c.statut === 'realisee' &&
      (c.realisee_at ? dansLaSemaine(c.realisee_at, s) : c.date_prevue >= s.lundi && c.date_prevue <= s.dimanche),
  ).length;
}

export interface CompteSemaine {
  faits: number;
  /** Passages convenus par semaine ; null si la fiche n'en dit rien. */
  frequence: number | null;
  /** La fréquence est atteinte (ou dépassée) : plus de passage dû cette semaine. */
  atteint: boolean;
  /** « 1 sur 2 cette semaine », « Fait cette semaine (2 sur 2) », « 1 passage cette semaine ». */
  libelle: string;
  /** Sous un titre « Cette semaine » : « 1 sur 2 », « Fait (2 sur 2) », « 1 passage ». */
  court: string;
}

/**
 * Ordre d'un passage dans la tournée : 0 = à servir ; 1 = encore prévu, mais
 * la fréquence de la semaine est déjà atteinte par d'autres passages (passage
 * en plus, mis à part) ; 2 = déjà pointé dans cette tournée (fait ou non fait).
 * Sans compte de la base (`faitsAilleurs` absent) ni fréquence, rien n'est mis à part.
 */
export function rangDansLaTournee(
  statut: 'prevue' | 'realisee' | 'non_realisee',
  faitsAilleurs: number | undefined,
  frequence: number | null | undefined,
): 0 | 1 | 2 {
  if (statut !== 'prevue') return 2;
  return faitsAilleurs != null && compteSemaine(faitsAilleurs, frequence).atteint ? 1 : 0;
}

/** Ce qu'on affiche à l'équipe : où en est l'abonné cette semaine. */
export function compteSemaine(faits: number, frequence: number | null | undefined): CompteSemaine {
  const f = frequence && frequence > 0 ? Math.floor(frequence) : null;
  if (f == null) {
    const nombre = `${faits} passage${faits > 1 ? 's' : ''}`;
    return {
      faits,
      frequence: null,
      atteint: false,
      libelle: faits === 0 ? 'Aucun passage cette semaine' : `${nombre} cette semaine`,
      court: faits === 0 ? 'Aucun passage' : nombre,
    };
  }
  const atteint = faits >= f;
  return {
    faits,
    frequence: f,
    atteint,
    libelle: atteint ? `Fait cette semaine (${faits} sur ${f})` : `${faits} sur ${f} cette semaine`,
    court: atteint ? `Fait (${faits} sur ${f})` : `${faits} sur ${f}`,
  };
}
