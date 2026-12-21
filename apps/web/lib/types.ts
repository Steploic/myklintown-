/** Lignes des tables du pivot précollecteurs (migration 20260928000004). */

export interface Plan {
  id: string;
  code: string;
  nom: string;
  description: string | null;
  duree_mois: number;
  prix_fcfa: number;
  passages_semaine: number;
  avantages: string[];
  ordre: number;
  actif: boolean;
}

export interface Entreprise {
  id: string;
  nom: string;
  telephone: string | null;
  email: string | null;
  siege: string | null;
  commune_id: string | null;
  statut: 'essai' | 'actif' | 'suspendu';
  /** Paiement en ligne (compte connecté Notch Pay) : « actif » une fois la vérification faite. */
  paiement_statut?: 'inactif' | 'en_verification' | 'actif' | 'refuse';
  paiement_compte_id?: string | null;
  /** Identité fiscale imprimée sur les factures (migration 20261019000014). */
  niu?: string | null;
  rccm?: string | null;
  adresse_fiscale?: string | null;
  /** Préfixe des numéros de facture (F001…), attribué une fois pour toutes. */
  prefixe_facture?: string;
  /** Vitrine et dossier administratif (migration 20261109000017). */
  devise?: string | null;
  logo_path?: string | null;
  quartiers?: string[];
  permis_env_path?: string | null;
  dossier_statut?: DossierStatut;
  dossier_motif?: string | null;
  dossier_soumis_at?: string | null;
  dossier_statue_at?: string | null;
  created_at: string;
}

/** Dossier du précollecteur : seul un dossier « valide » paraît dans l'annuaire. */
export type DossierStatut = 'incomplet' | 'soumis' | 'valide' | 'refuse';

export interface Zone {
  id: string;
  commune_id: string | null;
  nom: string;
  couleur: string;
  contour: GeoPolygon;
  notes: string | null;
}

export interface GeoPolygon {
  type: 'Polygon';
  coordinates: [number, number][][];
}

export interface Employe {
  id: string;
  entreprise_id: string;
  nom: string;
  telephone: string | null;
  fonction: string;
  actif: boolean;
  user_id?: string | null;
}

export interface Tricycle {
  id: string;
  entreprise_id: string;
  nom: string;
  immatriculation: string | null;
  capacite_kg: number | null;
  statut: 'actif' | 'maintenance' | 'hors_service';
}

export interface ClientStatut {
  id: string;
  entreprise_id: string;
  user_id: string | null;
  code: string;
  nom: string;
  telephone: string | null;
  email: string | null;
  adresse: string | null;
  quartier: string | null;
  lat: number | null;
  lng: number | null;
  zone_id: string | null;
  plan_id: string | null;
  statut: string;
  notes: string | null;
  est_demo: boolean;
  created_at: string;
  plan_nom: string | null;
  /** Depuis 20261110000018 : le tarif de l'abonné (montant par facture) et sa période, plus la grille. */
  plan_prix: number | null;
  plan_duree_mois: number | null;
  /** Tarif convenu avec l'abonné (devis), migration 20261110000018. */
  tarif_fcfa?: number | null;
  facturation_mois?: number;
  passages_semaine?: number | null;
  sacs_inclus?: boolean;
  sacs_volume_litres?: number | null;
  zone_nom: string | null;
  couverture_fin: string | null;
  nb_impayees: number;
  montant_impaye: number;
  plus_ancienne_echeance: string | null;
  statut_abonnement: string;
  /** Migration 20261019000013 : fin du délai de grâce, espèces à valider, consigne de terrain. */
  fin_grace?: string | null;
  montant_a_valider?: number;
  consigne_terrain?: ConsigneTerrain;
}

/** Que fait l'agent devant le portail (calculé par la base, recopié dans metier.ts pour le hors ligne). */
export type ConsigneTerrain = 'servir' | 'servir_rappeler' | 'ne_pas_servir' | 'verifier';

export interface Facture {
  id: string;
  entreprise_id: string;
  client_id: string;
  numero: string;
  plan_id: string | null;
  libelle: string | null;
  periode_debut: string;
  periode_fin: string;
  montant_fcfa: number;
  echeance: string;
  statut: 'emise' | 'payee' | 'annulee';
  created_at: string;
  // Facture conforme (migration 20261019000014) : montant_fcfa reste le TTC.
  montant_ht_fcfa?: number;
  tva_taux?: number | string;
  montant_tva_fcfa?: number;
  emetteur?: EmetteurFacture | null;
  destinataire?: DestinataireFacture | null;
  exercice?: number;
  sequence?: number | null;
  est_demo?: boolean;
  annulee_at?: string | null;
  motif_annulation?: string | null;
}

/** Instantané de l'émetteur, pris à l'émission de la facture. */
export interface EmetteurFacture {
  nom: string;
  telephone?: string | null;
  email?: string | null;
  siege?: string | null;
  adresse_fiscale?: string | null;
  niu?: string | null;
  rccm?: string | null;
  commune?: string | null;
  mention_tva?: string | null;
  mentions_legales?: string | null;
}

/** Instantané du client, pris à l'émission de la facture. */
export interface DestinataireFacture {
  nom: string;
  code: string;
  telephone?: string | null;
  email?: string | null;
  adresse?: string | null;
  quartier?: string | null;
}

export interface Paiement {
  id: string;
  facture_id: string;
  client_id: string;
  montant_fcfa: number;
  methode: string;
  reference: string | null;
  encaisse_par: string | null;
  /** Espèces reçues par un employé, ou Mobile Money déclaré par l'abonné : « a_valider » jusqu'à la validation du gérant. */
  statut?: 'valide' | 'a_valider' | 'rejete';
  /** « J'ai payé » de l'abonné (paiement direct, migration 20261217000037). */
  declare_par_abonne?: boolean;
  created_at: string;
}

export interface Tournee {
  id: string;
  entreprise_id: string;
  date: string;
  zone_id: string | null;
  tricycle_id: string | null;
  employe_id: string | null;
  statut: string;
  debut_at: string | null;
  fin_at: string | null;
  notes: string | null;
  created_at: string;
  /** Comment les clients ont été choisis : tous, zone, choix sur la carte (migration 20261130000032). */
  perimetre?: string | null;
  quartiers?: string[] | null;
  /** Secteur tracé (choix sur la carte) : affichage seulement. */
  contour?: GeoPolygon | null;
}

export interface Collecte {
  id: string;
  entreprise_id: string;
  tournee_id: string | null;
  client_id: string;
  date_prevue: string;
  statut: 'prevue' | 'realisee' | 'non_realisee';
  motif: string | null;
  realisee_at: string | null;
  employe_id: string | null;
  confirmation_client: 'confirmee' | 'contestee' | null;
  confirmation_at: string | null;
}

export interface Incident {
  id: string;
  entreprise_id: string;
  client_id: string | null;
  collecte_id: string | null;
  tournee_id: string | null;
  auteur_id: string;
  source: 'precollecteur' | 'client';
  categorie: string;
  description: string | null;
  media_path: string | null;
  media_type: 'photo' | 'video' | null;
  capture_at: string | null;
  lat: number | null;
  lng: number | null;
  statut: string;
  created_at: string;
}

export interface ActionState {
  error?: string;
  ok?: string;
  /** L'échec vient du réseau (à retenter), pas d'un refus. */
  reseau?: boolean;
}

/** Demande de devis de l'abonné connecté (migration 20261110000018). */
export interface DemandeDevis {
  id: string;
  categorie: string;
  quartier: string;
  passages_semaine: number;
  statut: 'en_attente' | 'devis_recu' | 'acceptee' | 'annulee';
  created_at: string;
}

/** Devis reçu par l'abonné (`mes_devis`), avec la vitrine du précollecteur. */
export interface DevisRecu {
  devis_id: string;
  statut: 'propose' | 'refuse';
  tarif_fcfa: number;
  facturation_mois: number;
  passages_semaine: number;
  sacs_inclus: boolean;
  sacs_volume_litres: number | null;
  note: string | null;
  created_at: string;
  entreprise_nom: string;
  entreprise_devise: string | null;
  entreprise_logo: string | null;
}

/**
 * Demande de devis qu'aucun précollecteur vérifié ne reçoit (`demandes_devis_a_orienter`,
 * équipe MyKlinTown seulement) : identité comprise, pour rappeler l'abonné.
 */
export interface DemandeAOrienter {
  id: string;
  created_at: string;
  categorie: string;
  nom: string;
  telephone: string;
  whatsapp: string | null;
  commune_id: string | null;
  commune: string | null;
  quartier: string;
  repere: string;
  passages_semaine: number;
  /** Précollecteur choisi par l'abonné, dont le dossier n'est plus vérifié. */
  cible: string | null;
  /** Précollecteurs qui travaillent dans ce secteur sans être encore vérifiés. */
  precollecteurs_secteur: number;
}

/** Demande ouverte vue par un précollecteur vérifié (`demandes_devis_ouvertes`) : identité masquée. */
export interface DemandeOuverte {
  id: string;
  categorie: string;
  commune: string | null;
  quartier: string;
  acces_voie: string | null;
  gabarit_max: string | null;
  inaccessible_pluies: boolean;
  passages_semaine: number;
  sacs_besoin: boolean;
  sacs_volume_litres: number | null;
  details: Record<string, string | number | boolean | string[]> | null;
  ciblee: boolean;
  created_at: string;
  mon_devis_id: string | null;
  mon_devis_statut: 'propose' | 'accepte' | 'refuse' | 'retire' | 'caduc' | null;
  mon_tarif_fcfa: number | null;
  mon_facturation_mois: number | null;
  nb_devis: number;
}
