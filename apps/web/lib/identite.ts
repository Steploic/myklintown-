/**
 * Photos de la carte nationale d'identité, recto et verso (migration
 * 20261130000033), décisions de l'équipe du 30/11/2026 :
 *
 *   • le RESPONSABLE de la structure (le gérant) la dépose dans son dossier :
 *     sans elle, le dossier ne peut pas être validé ;
 *   • le gérant photographie celle de chaque EMPLOYÉ depuis la flotte, en cas
 *     de litige grave : demandée, jamais bloquante ;
 *   • seuls le gérant et l'équipe MyKlinTown les voient ; seau privé
 *     `identites`, photo ouverte par un lien signé de 60 secondes ;
 *   • effacée 3 ans après le départ de l'employé (fiche désactivée).
 *
 * Loi n° 2024/017 du 23 décembre 2024 relative à la protection des données à
 * caractère personnel au Cameroun.
 */
import { CONTACT } from './contact';

export const SEAU_IDENTITES = 'identites';
export const FACES = ['recto', 'verso'] as const;
export type Face = (typeof FACES)[number];

/** Photos seulement, comme le seau : JPEG, PNG ou WebP, 5 Mo au plus. */
export const TYPES_PHOTO_IDENTITE = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const TAILLE_MAX_IDENTITE = 5 * 1024 * 1024;
/** Côté le plus long d'une photo envoyée : une CNI reste lisible, l'envoi tient sur un réseau mobile. */
export const COTE_MAX_PX = 1600;
/** Durée d'un lien signé vers une photo (secondes) : créé à la demande, jamais écrit dans la page. */
export const DUREE_LIEN_IDENTITE_S = 60;

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Une photo enregistrée (table `pieces_identite`). */
export interface PieceIdentite {
  id: string;
  employe_id: string | null;
  face: Face;
  created_at: string;
  effacer_apres: string | null;
}

/**
 * Chemin d'une photo dans le seau : `{entreprise}/{responsable|employé}/{face}-{horodatage}.{ext}`.
 * C'est le format que vérifient la politique du seau et `enregistrer_piece_identite`.
 */
export function cheminIdentite(
  entrepriseId: string,
  employeId: string | null,
  face: Face,
  typeMime: string,
  maintenant: number = Date.now(),
): string {
  const ext = EXTENSIONS[typeMime];
  if (!ext) throw new Error('Format non accepté : une photo JPEG, PNG ou WebP.');
  return `${entrepriseId}/${employeId ?? 'responsable'}/${face}-${maintenant}.${ext}`;
}

/** Vérifie une photo avant envoi ; renvoie le message d'erreur, ou null. */
export function verifierPhotoIdentite(fichier: { type: string; size: number }): string | null {
  if (!(TYPES_PHOTO_IDENTITE as readonly string[]).includes(fichier.type)) {
    return 'Une photo de la carte (JPEG, PNG ou WebP), pas un PDF ni un autre fichier.';
  }
  if (fichier.size <= 0) return 'Photo vide : reprenez-la.';
  if (fichier.size > TAILLE_MAX_IDENTITE) return `Photo trop lourde : ${TAILLE_MAX_IDENTITE / 1024 / 1024} Mo au plus.`;
  return null;
}

/** Dimensions d'une photo réduite pour l'envoi : côté le plus long à `max` pixels, proportions gardées, jamais agrandie. */
export function dimensionsReduites(largeur: number, hauteur: number, max: number = COTE_MAX_PX): { largeur: number; hauteur: number } {
  if (!(largeur > 0) || !(hauteur > 0)) return { largeur: 0, hauteur: 0 };
  const echelle = Math.min(1, max / Math.max(largeur, hauteur));
  return { largeur: Math.max(1, Math.round(largeur * echelle)), hauteur: Math.max(1, Math.round(hauteur * echelle)) };
}

/** Où en est la CNI d'une personne : les deux faces, une seule, aucune. */
export function etatCni(faces: readonly string[]): 'complete' | 'partielle' | 'absente' {
  const deposees = new Set(faces.filter((f) => f === 'recto' || f === 'verso'));
  return deposees.size === 2 ? 'complete' : deposees.size === 1 ? 'partielle' : 'absente';
}

export const LIBELLES_CNI: Record<ReturnType<typeof etatCni>, { label: string; chip: string }> = {
  complete: { label: 'CNI recto et verso', chip: 'chip-ok' },
  partielle: { label: 'CNI : une face manque', chip: 'chip-relance' },
  absente: { label: 'CNI à photographier', chip: 'chip-relance' },
};

/** Texte lu par le gérant à l'employé photographié, avant l'envoi (version courte, choisie le 30/11/2026). */
export function texteInformationEmploye(entreprise: string): string {
  return `Photo de votre CNI gardée par MyKlinTown et ${entreprise.trim() || 'votre employeur'} en cas de litige, jamais publiée. Pour la voir ou l’effacer : ${CONTACT.email}.`;
}

/** Texte lu par le responsable dans son dossier. */
export function texteInformationResponsable(): string {
  return `Photo de votre CNI gardée par MyKlinTown pour savoir qui inscrit l’entreprise, jamais publiée. Pour la voir ou l’effacer : ${CONTACT.email}.`;
}

/** Adresse qui ouvre une photo : le serveur vérifie l'accès, crée un lien de 60 s et y renvoie. */
export function lienPhotoIdentite(id: string): string {
  return `/api/identite/${encodeURIComponent(id)}`;
}

/** Faces déposées, par personne (`responsable` ou l'identifiant de l'employé). */
export function facesParPersonne(pieces: readonly Pick<PieceIdentite, 'employe_id' | 'face' | 'id'>[]): Map<string, Map<Face, string>> {
  const m = new Map<string, Map<Face, string>>();
  for (const p of pieces) {
    const cle = p.employe_id ?? 'responsable';
    if (!m.has(cle)) m.set(cle, new Map());
    m.get(cle)!.set(p.face, p.id);
  }
  return m;
}
