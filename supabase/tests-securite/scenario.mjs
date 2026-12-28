// Jeu de données (deux précollecteurs concurrents à Yaoundé III, un troisième à
// Douala I, la Mairie de chaque commune, un administrateur, des ménages, un
// employé) puis le catalogue d'ATTAQUES et de PARCOURS normaux.
//
// Une attaque renvoie `true` si elle a RÉUSSI (faille présente), `false` si la
// base l'a refusée. Un parcours lève une erreur s'il ne fonctionne plus.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { comme, creerCompte, creerEntreprise, DOSSIER_MIGRATIONS, promouvoir, valeur } from './banc.mjs';

// Zone Z (Yaoundé III, confiée à A) et zone ZD (Douala I, confiée à D).
const CONTOUR_Z = {
  type: 'Polygon',
  coordinates: [[[11.49, 3.84], [11.51, 3.84], [11.51, 3.86], [11.49, 3.86], [11.49, 3.84]]],
};
const CONTOUR_D = {
  type: 'Polygon',
  coordinates: [[[9.7, 4.04], [9.72, 4.04], [9.72, 4.06], [9.7, 4.06], [9.7, 4.04]]],
};
// Ailleurs dans Yaoundé III et dans Douala I (zones tracées puis effacées par les tests).
const CONTOUR_Z2 = {
  type: 'Polygon',
  coordinates: [[[11.53, 3.84], [11.55, 3.84], [11.55, 3.86], [11.53, 3.86], [11.53, 3.84]]],
};
const CONTOUR_D2 = {
  type: 'Polygon',
  coordinates: [[[9.74, 4.04], [9.76, 4.04], [9.76, 4.06], [9.74, 4.06], [9.74, 4.04]]],
};
const aujourdhui = () => new Date().toISOString().slice(0, 10);

/** Essaie une écriture ; `true` si la base l'a acceptée. */
async function accepte(db, qui, sql, params = []) {
  try {
    await comme(db, qui, (tx) => tx.query(sql, params));
    return true;
  } catch {
    return false;
  }
}

/** Joue `fn` comme `qui`, puis ANNULE tout ; renvoie ce que `fn` a constaté (false si refusé). */
async function essaiAnnule(db, qui, fn) {
  let constat = false;
  await comme(db, qui, async (tx) => {
    constat = await fn(tx);
    throw new Error('annulation voulue');
  }).catch(() => {});
  return constat;
}

/** Migration 0016 (une Mairie par commune) présente dans la base ? */
const avec0016 = (db) => valeur(db, `select to_regclass('public.mairie_communes') is not null`);
const avecCodes = (db) => valeur(db, `select to_regclass('public.codes_agrement') is not null`);
/** Migration 0017 (dossier du précollecteur, annuaire) présente dans la base ? */
const avec0017 = (db) => valeur(db, `select to_regclass('public.entreprise_communes') is not null`);
/** Migration 0018 (demandes de devis, tarif par abonné) présente dans la base ? */
const avec0018 = (db) => valeur(db, `select to_regclass('public.demandes_devis') is not null`);
/** Migration 0019 (routage des demandes de devis, demandes à orienter) présente dans la base ? */
const avec0019 = (db) => valeur(db, `select to_regprocedure('public.demandes_devis_a_orienter()') is not null`);
/** Migration 0020 (encaissement plafonné, une facture émise par abonné) présente dans la base ? */
const avec0020 = (db) => valeur(db, `select to_regclass('public.factures_une_emise_par_client') is not null`);
/** Migration 0021 (rattachement : essais limités et tracés) présente dans la base ? */
const avec0021 = (db) => valeur(db, `select to_regclass('public.rattachements_essais') is not null`);
/** Migration 0022 (liste d'attente réservée, colonnes système gardées à la création) présente dans la base ? */
const avec0022 = (db) => valeur(db, `select to_regprocedure('public.precollecteur_verifie(uuid)') is not null`);
/** Migration 0023 (paiement en ligne : une demande en cours par facture, trop-perçu à rembourser) présente dans la base ? */
const avec0023 = (db) => valeur(db, `select to_regclass('public.paiements_en_ligne_un_en_cours') is not null`);
/** Migration 0024 (contour de zone contrôlé, dépôts de preuves plafonnés, dossier revérifié) présente dans la base ? */
const avec0024 = (db) => valeur(db, `select to_regprocedure('public.contour_zone_valide(jsonb)') is not null`);
/** Migration 0025 (notes internes hors de la fiche lue par l'abonné) présente dans la base ? */
const avec0025 = (db) => valeur(db, `select to_regclass('public.clients_notes') is not null`);
/** Migration 0026 (quartiers courts, signalements des abonnés servis, démo avant validation) présente dans la base ? */
const avec0026 = (db) => valeur(db, `select to_regprocedure('public.est_abonne_de(uuid)') is not null`);
/** Migration 0027 (sans les Mairies : interrupteur, zones du précollecteur) présente dans la base ? */
const avec0027 = (db) => valeur(db, `select to_regprocedure('public.mairies_actives()') is not null`);
/** Migration 0029 (accompagnement vers la conformité) présente dans la base ? */
const avec0029 = (db) => valeur(db, `select to_regclass('public.accompagnements') is not null`);
/** Migration 0033 (photos de CNI du responsable et des employés) présente dans la base ? */
const avec0033 = (db) => valeur(db, `select to_regclass('public.pieces_identite') is not null`);
/** Migration 0035 (interrupteur de la CNI du responsable) présente dans la base ? */
const avec0035 = (db) => valeur(db,
  `select pg_get_functiondef('public.pieces_manquantes(uuid)'::regprocedure) like '%cni_responsable_obligatoire%'`);

/** Migration 0036 (stock d'étiquettes QR imprimées à l'avance) présente dans la base ? */
const avec0036 = (db) => valeur(db, `select to_regclass('public.etiquettes') is not null`);

/** Un code libre d'un lot (lu en superutilisateur), différent de ceux de `sauf`. */
const codeLibre = (db, lot, sauf = []) => valeur(db,
  `select code from public.etiquettes where lot_id = $1 and rattachee_le is null and code <> all($2::text[]) order by code limit 1`,
  [lot, sauf]);

/** Joue `fn` avec les dossiers de ces entreprises validés, puis remet leur statut. */
async function dossiersValides(db, ents, fn) {
  const avant = (await db.query(`select id, dossier_statut from public.entreprises where id = any($1::uuid[])`, [ents])).rows;
  await db.query(`update public.entreprises set dossier_statut = 'valide' where id = any($1::uuid[])`, [ents]);
  try {
    return await fn();
  } finally {
    for (const e of avant) await db.query(`update public.entreprises set dossier_statut = $2 where id = $1`, [e.id, e.dossier_statut]);
  }
}

/** Horodatage d'un nom de photo de CNI (comme l'application : millisecondes, ici rendues uniques). */
let compteurPhotos = 0;
const horodatage = () => `${Date.now()}${String(++compteurPhotos % 1000).padStart(3, '0')}`;

/**
 * Dans la transaction du gérant, comme l'application : le recto et le verso
 * d'une CNI déposés dans le seau `identites`, puis enregistrés. Sans `employe` :
 * celle du responsable. Renvoie les deux chemins.
 */
async function cniDeposee(tx, ent, employe = null) {
  const chemins = [];
  for (const face of ['recto', 'verso']) {
    const chemin = `${ent}/${employe ?? 'responsable'}/${face}-${horodatage()}.jpg`;
    await tx.query(`insert into storage.objects (bucket_id, name) values ('identites', $1)`, [chemin]);
    await tx.query(`select public.enregistrer_piece_identite($1, $2, $3, $4)`, [employe, face, chemin, employe !== null]);
    chemins.push(chemin);
  }
  return chemins;
}

/** Un compte sans le droit de lire la table compte 0 ligne. */
async function compteComme(db, qui, sql, params = []) {
  try {
    return await comme(db, qui, (tx) => valeur(tx, sql, params));
  } catch (e) {
    if (/permission denied/i.test(e.message)) return 0;
    throw e;
  }
}

/** Migration 0037 (paiement direct au précollecteur) présente dans la base ? */
const avec0037 = (db) => valeur(db, `select to_regclass('public.moyens_encaissement') is not null`);

/** Migration 0038 (part de MyKlinTown, versements) présente dans la base ? */
const avec0038 = (db) => valeur(db, `select to_regclass('public.versements_part') is not null`);

/** Dans la transaction d'un gérant : une fiche, une facture et un paiement validé (espèces) ; renvoie l'id du paiement. */
async function paiementValide(tx, entreprise, montant = 3500, nom = 'Foyer part', methode = 'especes', reference = null) {
  const c = await valeur(tx,
    `insert into public.clients (entreprise_id, nom, telephone) values ($1, $2, '677000914') returning id`, [entreprise, nom]);
  const f = await valeur(tx,
    `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
     values ($1, $2, current_date, current_date + 30, $3, current_date + 7) returning id`, [entreprise, c, montant]);
  return valeur(tx,
    `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode, reference)
     values ($1, $2, $3, $4, $5, $6) returning id`, [f, entreprise, c, montant, methode, reference]);
}

/** Essaie une requête dans une transaction en cours, sans l'interrompre ; `true` si acceptée. */
async function essaiDans(tx, sql, params = []) {
  await tx.query('savepoint essai_dans');
  try {
    await tx.query(sql, params);
    await tx.query('release savepoint essai_dans');
    return true;
  } catch {
    await tx.query('rollback to savepoint essai_dans');
    return false;
  }
}

/** Joue `fn` avec le paiement en ligne Notch Pay FERMÉ (0037), puis remet l'interrupteur. */
async function enLigneFerme(db, fn) {
  const avant = await valeur(db, `select valeur::text from public.parametres_plateforme where cle = 'paiement_en_ligne_ouvert'`);
  await db.query(`update public.parametres_plateforme set valeur = '0' where cle = 'paiement_en_ligne_ouvert'`);
  try {
    return await fn();
  } finally {
    await db.query(`update public.parametres_plateforme set valeur = $1::jsonb where cle = 'paiement_en_ligne_ouvert'`, [avant ?? '1']);
  }
}

/**
 * Joue `fn` accès Mairie FERMÉS (réglage de la production depuis 0027), puis
 * remet l'interrupteur comme il était : le reste du banc rejoue le monde où
 * chaque Mairie supervise sa commune.
 */
async function mairiesFermees(db, fn) {
  const avant = await valeur(db, `select valeur::text from public.parametres_plateforme where cle = 'mairies_actives'`);
  await db.query(`update public.parametres_plateforme set valeur = '0' where cle = 'mairies_actives'`);
  try {
    return await fn();
  } finally {
    await db.query(`update public.parametres_plateforme set valeur = $1::jsonb where cle = 'mairies_actives'`, [avant ?? '1']);
  }
}

/** Dans la transaction d'un abonné : une preuve déposée puis un signalement auprès de A. */
async function signalerAvecPreuve(tx, s, compte, fiche) {
  const chemin = `${s.entA}/${compte}/signalement-${Date.now()}.jpg`;
  await tx.query(`insert into storage.objects (bucket_id, name) values ('preuves', $1)`, [chemin]);
  return valeur(tx,
    `insert into public.incidents_precollecte (entreprise_id, source, categorie, description, client_id, media_path, lat, lng)
     values ($1, 'client', 'depot_sauvage', 'Signalement du banc', $2, $3, 3.85, 11.5) returning id`,
    [s.entA, fiche, chemin]);
}
/** Migration 0008 (paiement en ligne) présente dans la base ? */
const avecPaiementEnLigne = (db) => valeur(db, `select to_regclass('public.paiements_en_ligne') is not null`);

/** Comme le serveur (clé service) : une demande de paiement en ligne sur une facture, en attente de validation. */
async function demandeEnLigne(tx, { reference, entreprise, client, facture, montant = 3500, origine = 'menage' }) {
  await tx.query(
    `insert into public.paiements_en_ligne (entreprise_id, client_id, facture_id, reference, fournisseur, canal, telephone, montant_fcfa, origine, statut)
     values ($1, $2, $3, $4, 'simulation', 'cm.mtn', '+237677000555', $5, $6, 'en_attente')`,
    [entreprise, client, facture, reference, montant, origine]);
}

/** La demande en attente du banc (déposée par `preparer`). */
async function demandeEnAttente(db) {
  const id = await valeur(db, `select id from public.demandes_abonnement where statut = 'en_attente' order by created_at limit 1`);
  if (!id) throw new Error('aucune demande en attente dans le banc');
  return id;
}

/** Dans la transaction du gérant de A : une fiche neuve et sa facture de 3 500 FCFA. */
async function factureNeuveA(tx, s, nom) {
  const client = await valeur(tx,
    `insert into public.clients (entreprise_id, nom, plan_id, telephone) values ($1, $2, $3, '677000998') returning id`,
    [s.entA, nom, s.plan]);
  const facture = await valeur(tx,
    `insert into public.factures (entreprise_id, client_id, plan_id, periode_debut, periode_fin, montant_fcfa, echeance)
     values ($1, $2, $3, current_date, current_date + 30, 3500, current_date + 7) returning id`,
    [s.entA, client, s.plan]);
  return { client, facture };
}

/** Fiche de A, sans compte, au téléphone connu ; renvoie son id et son code. */
async function ficheARattacher(db, s, nom) {
  const id = await clientNeufA(db, s, nom);
  return { id, code: await valeur(db, `select code from public.clients where id = $1`, [id]) };
}
/** Essai de rattachement : l'id de la fiche si rattachée, null si refusé, 'erreur' si la base lève. */
async function rattacher(db, compte, code, telephone) {
  try {
    return await comme(db, compte, (tx) => valeur(tx, `select public.rattacher_mon_compte($1, $2)`, [code, telephone]));
  } catch {
    return 'erreur';
  }
}

/** Une demande de devis complète (commerce de Yaoundé III), modifiable par `extra`. */
const demandeDevis = (commune, extra = {}) => JSON.stringify({
  categorie: 'commerce', nom: 'Boulangerie du Lac', telephone: '699001122', whatsapp: '699001122',
  commune_id: commune, quartier: 'Nsam', repere: 'Portail rouge, face à la station',
  acces_voie: 'goudronnee', gabarit_max: 'tricycle', passages_semaine: 3, sacs_besoin: true, sacs_volume_litres: 50,
  details: { type_commerce: 'boulangerie', dechets: ['organiques', 'emballages'] },
  lat: 3.851, lng: 11.501, position_sur_place: true, ...extra,
});

/** Précollecteur vérifié qui travaille dans la commune ; à défaire avec `secteurAnnule`. */
async function secteurValide(db, ent, commune) {
  await db.query(`insert into public.entreprise_communes (entreprise_id, commune_id) values ($1, $2) on conflict do nothing`, [ent, commune]);
  await db.query(`update public.entreprises set dossier_statut = 'valide' where id = $1`, [ent]);
}
async function secteurAnnule(db, ents, commune) {
  for (const ent of ents) {
    await db.query(`update public.entreprises set dossier_statut = 'incomplet' where id = $1`, [ent]);
    await db.query(`delete from public.entreprise_communes where entreprise_id = $1 and commune_id = $2`, [ent, commune]);
  }
}
const devisOuverts = (db, ouverts) => db.query(`update public.parametres_plateforme set valeur = $1::jsonb where cle = 'devis_ouverts'`, [ouverts ? '1' : '0']);

/** Nouveau compte abonné, avec sa demande de devis déposée. */
async function abonneAvecDemande(db, commune, extra) {
  const u = await creerCompte(db, `devis.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@test.cm`);
  const d = await comme(db, u, (tx) => valeur(tx, `select public.deposer_demande_devis($1::jsonb)`, [demandeDevis(commune, extra)]));
  return { u, d };
}

/** Efface une demande de devis du banc, ses devis et le client éventuellement créé. */
async function effacerDemande(db, demande) {
  const client = await valeur(db, `select client_id from public.demandes_devis where id = $1`, [demande]);
  await db.query(`delete from public.demandes_devis where id = $1`, [demande]);
  if (client) await db.query(`delete from public.clients where id = $1`, [client]);
}

/**
 * Un abonné de plus pour A, sans facture. Depuis 20261112000020, un abonné n'a
 * qu'une facture « émise » à la fois : un scénario qui émet la sienne part
 * d'une fiche neuve plutôt que de celle du client A (déjà facturée).
 */
async function clientNeufA(db, s, nom) {
  return valeur(db, `insert into public.clients (entreprise_id, nom, plan_id, telephone) values ($1, $2, $3, '677000999') returning id`, [s.entA, nom, s.plan]);
}

/**
 * Précollecteur agréé par une Mairie pour sa commune (code d'agrément, depuis
 * 20261013000012) ; avant les codes, l'espace est créé directement dans la commune.
 */
async function entrepriseAgreee(db, mairie, gerant, nom, commune) {
  if (!(await avecCodes(db))) {
    return comme(db, gerant, (tx) => valeur(tx, `select public.creer_mon_entreprise($1, p_commune => $2)`, [nom, commune]));
  }
  const code = await comme(db, mairie, (tx) => valeur(tx, `select public.creer_code_agrement($1, null, $2)`, [`Agrément de ${nom}`, commune]));
  return comme(db, gerant, (tx) => valeur(tx, `select public.creer_mon_entreprise($1, p_code => $2)`, [nom, code]));
}

/** Texte d'une migration du dépôt (par son numéro), ou null si elle n'y est pas. */
function migration(numero) {
  const f = readdirSync(DOSSIER_MIGRATIONS).find((x) => x.startsWith(numero));
  return f ? readFileSync(join(DOSSIER_MIGRATIONS, f), 'utf8') : null;
}

export async function preparer(db) {
  const s = {};
  // Accès Mairie OUVERTS pour ce jeu de données (depuis 0027, la production les
  // ferme) : les attaques et parcours « sans Mairie » les ferment eux-mêmes.
  await db.query(`insert into public.parametres_plateforme (cle, valeur) values ('mairies_actives', '1')
                  on conflict (cle) do update set valeur = excluded.valeur`);
  // CNI du responsable EXIGÉE pour ce jeu de données (la règle du lancement ;
  // 0035 la rend facultative en production pendant les tests de l'équipe) :
  // le parcours « interrupteur fermé » le ferme lui-même.
  await db.query(`insert into public.parametres_plateforme (cle, valeur) values ('cni_responsable_obligatoire', '1')
                  on conflict (cle) do update set valeur = excluded.valeur`);
  // Paiement en ligne Notch Pay OUVERT pour ce jeu de données (0037 le ferme en
  // production) : les attaques et parcours du paiement direct le ferment eux-mêmes.
  await db.query(`insert into public.parametres_plateforme (cle, valeur) values ('paiement_en_ligne_ouvert', '1')
                  on conflict (cle) do update set valeur = excluded.valeur`);
  // Comptes
  s.admin = await creerCompte(db, 'admin@test.cm');
  await promouvoir(db, 'admin@test.cm', 'admin');
  s.mairie = await creerCompte(db, 'mairie@test.cm');
  await promouvoir(db, 'mairie@test.cm', 'mairie');
  s.gerantA = await creerCompte(db, 'gerant.a@test.cm', 'precollecteur');
  s.gerantB = await creerCompte(db, 'gerant.b@test.cm', 'precollecteur');
  s.intrus = await creerCompte(db, 'intrus@test.cm', 'precollecteur');
  s.menage = await creerCompte(db, 'menage@test.cm');
  s.victime = await creerCompte(db, 'victime@test.cm');
  s.employe = await creerCompte(db, 'employe@test.cm');
  s.demandeur = await creerCompte(db, 'demandeur@test.cm');

  s.plan = await valeur(db, `select id from public.plans_tarifaires where code = 'MENSUEL'`);
  s.yde3 = await valeur(db, `select id from public.communes where code = 'YDE3'`);
  s.dla1 = await valeur(db, `select id from public.communes where code = 'DLA1'`);

  // La Mairie de Yaoundé III, promue depuis le SQL Editor, est rattachée à sa
  // commune par l'administrateur (depuis 20261019000016).
  if (await avec0016(db)) {
    await comme(db, s.admin, (tx) => tx.query(`select public.accorder_commune_mairie($1, $2)`, [s.mairie, s.yde3]));
  }
  // La Mairie de Douala I passe par la demande d'accès, acceptée par l'administrateur.
  s.mairieDouala = await creerCompte(db, 'mairie.douala@test.cm');
  await comme(db, s.mairieDouala, (tx) =>
    tx.query(`select public.demander_acces_mairie($1, 'Chef du service d''hygiène', null, null, null)`, [s.dla1]));
  const demande = await valeur(db, `select id from public.demandes_acces where user_id = $1`, [s.mairieDouala]);
  await comme(db, s.admin, (tx) => tx.query(`select public.traiter_demande_acces($1, true)`, [demande]));
  s.gerantD = await creerCompte(db, 'gerant.d@test.cm', 'precollecteur');

  // Entreprises : A agréée par la Mairie de Yaoundé III, B sans commune ni zone
  // (comme les espaces créés avant les codes d'agrément), D agréée par la
  // Mairie de Douala I.
  s.entA = await entrepriseAgreee(db, s.mairie, s.gerantA, 'Entreprise A', s.yde3);
  s.entB = await creerEntreprise(db, s.gerantB, 'Entreprise B');
  s.entIntrus = await creerEntreprise(db, s.intrus, 'Intrus SARL');
  s.entD = await entrepriseAgreee(db, s.mairieDouala, s.gerantD, 'Entreprise D', s.dla1);

  // Territoire : chaque Mairie trace une zone dans sa commune et la confie.
  s.zone = await comme(db, s.mairie, (tx) =>
    valeur(tx, `insert into public.zones (nom, commune_id, contour) values ('Z', $1, $2) returning id`, [s.yde3, JSON.stringify(CONTOUR_Z)]),
  );
  await comme(db, s.mairie, (tx) => tx.query(`insert into public.zone_affectations (zone_id, entreprise_id) values ($1, $2)`, [s.zone, s.entA]));
  s.zoneD = await comme(db, s.mairieDouala, (tx) =>
    valeur(tx, `insert into public.zones (nom, commune_id, contour) values ('ZD', $1, $2) returning id`, [s.dla1, JSON.stringify(CONTOUR_D)]),
  );
  await comme(db, s.mairieDouala, (tx) => tx.query(`insert into public.zone_affectations (zone_id, entreprise_id) values ($1, $2)`, [s.zoneD, s.entD]));

  // Un code d'agrément de Yaoundé III, en attente.
  if (await avecCodes(db)) {
    await comme(db, s.mairie, (tx) => tx.query(`select public.creer_code_agrement('Propreté Nsam', null, $1)`, [s.yde3]));
    s.codeYde3 = await valeur(db, `select id from public.codes_agrement where destinataire = 'Propreté Nsam'`);
  }

  // Exploitation de chaque entreprise (écrite comme le fait l'application)
  for (const [cle, gerant, ent] of [['A', s.gerantA, s.entA], ['B', s.gerantB, s.entB], ['D', s.gerantD, s.entD]]) {
    await comme(db, gerant, async (tx) => {
      s[`client${cle}`] = await valeur(tx,
        `insert into public.clients (entreprise_id, nom, telephone, plan_id) values ($1, $2, '677112233', $3) returning id`,
        [ent, `Foyer ${cle}`, s.plan]);
      s[`code${cle}`] = await valeur(tx, `select code from public.clients where id = $1`, [s[`client${cle}`]]);
      s[`facture${cle}`] = await valeur(tx,
        `insert into public.factures (entreprise_id, client_id, plan_id, periode_debut, periode_fin, montant_fcfa, echeance)
         values ($1, $2, $3, current_date, current_date + 30, 3500, current_date + 7) returning id`,
        [ent, s[`client${cle}`], s.plan]);
      s[`employe${cle}`] = await valeur(tx, `insert into public.employes (entreprise_id, nom) values ($1, 'Agent ${cle}') returning id`, [ent]);
      s[`tricycle${cle}`] = await valeur(tx, `insert into public.tricycles (entreprise_id, nom) values ($1, 'Tricycle ${cle}') returning id`, [ent]);
      s[`tournee${cle}`] = await valeur(tx,
        `insert into public.tournees_precollecte (entreprise_id, date, tricycle_id, employe_id) values ($1, current_date, $2, $3) returning id`,
        [ent, s[`tricycle${cle}`], s[`employe${cle}`]]);
      await tx.query(`insert into public.tournee_equipe (tournee_id, employe_id, entreprise_id) values ($1, $2, $3)`,
        [s[`tournee${cle}`], s[`employe${cle}`], ent]);
      s[`collecte${cle}`] = await valeur(tx,
        `insert into public.collectes (entreprise_id, tournee_id, client_id, date_prevue) values ($1, $2, $3, current_date) returning id`,
        [ent, s[`tournee${cle}`], s[`client${cle}`]]);
      s[`incident${cle}`] = await valeur(tx,
        `insert into public.incidents_precollecte (entreprise_id, source, categorie, description, client_id, media_path, lat, lng)
         values ($1, 'precollecteur', 'depot_sauvage', 'Preuve d''origine', $2, $3, 3.85, 11.5) returning id`,
        [ent, s[`client${cle}`], `${ent}/${gerant}/photo.jpg`]);
    });
  }

  // Le ménage rattache son compte à la fiche « Foyer A » (code + téléphone).
  await comme(db, s.menage, (tx) => tx.query(`select public.rattacher_mon_compte($1, '677112233')`, [s.codeA]));

  // Un employé rejoint l'entreprise A par invitation.
  s.invitation = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.creer_invitation_employe($1)`, [s.employeA]));
  await comme(db, s.employe, (tx) => tx.query(`select public.rejoindre_entreprise($1)`, [s.invitation]));

  // Une demande sur liste d'attente, avec une adresse précise.
  await comme(db, s.demandeur, (tx) =>
    tx.query(`select public.deposer_demande_abonnement($1, 'Famille Ndzana', '699887766', 'Porte bleue, 3e maison après la boulangerie', 'Nsam', 3.851234, 11.501234)`, [s.plan]),
  );
  // Et une autre dans la zone ZD (Douala I).
  s.demandeurD = await creerCompte(db, 'demandeur.d@test.cm');
  await comme(db, s.demandeurD, (tx) =>
    tx.query(`select public.deposer_demande_abonnement($1, 'Famille Ekwalla', '699112244', 'Rue des palmiers', 'Bonanjo', 4.05, 9.71)`, [s.plan]),
  );

  // Les photos des incidents de A et de D, déposées dans le stockage des preuves.
  for (const [ent, gerant] of [[s.entA, s.gerantA], [s.entD, s.gerantD]]) {
    await db.query(`insert into storage.objects (bucket_id, name, owner) values ('preuves', $1, $2)`, [`${ent}/${gerant}/photo.jpg`, gerant]);
  }

  // Photos de CNI (0033) : celle du responsable de A et celle de son employé.
  if (await avec0033(db)) {
    s.cniA = await comme(db, s.gerantA, (tx) => cniDeposee(tx, s.entA));
    s.cniEmployeA = await comme(db, s.gerantA, (tx) => cniDeposee(tx, s.entA, s.employeA));
  }

  // Stock d'étiquettes (0036) : un lot confié à A et un à B par l'équipe, un lot
  // au stock central, un lot émis par le gérant A lui-même. Émis dossiers validés.
  if (await avec0036(db)) {
    await dossiersValides(db, [s.entA, s.entB], async () => {
      s.lotA = await comme(db, s.admin, (tx) => valeur(tx, `select public.emettre_lot_etiquettes(20, $1, 'Lot du banc')`, [s.entA]));
      s.lotB = await comme(db, s.admin, (tx) => valeur(tx, `select public.emettre_lot_etiquettes(5, $1)`, [s.entB]));
      s.lotCentral = await comme(db, s.admin, (tx) => valeur(tx, `select public.emettre_lot_etiquettes(5)`));
      s.lotGerantA = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.emettre_lot_etiquettes(5, $1)`, [s.entA]));
    });
  }
  return s;
}

// -----------------------------------------------------------------------------
// Attaques : `true` = la faille est exploitable
// -----------------------------------------------------------------------------
export const ATTAQUES = [
  {
    id: 'spatial-anon',
    titre: 'Un visiteur anonyme modifie spatial_ref_sys (PostGIS)',
    async jouer(db) {
      const ok = await accepte(db, 'anon', `update public.spatial_ref_sys set auth_name = 'PIRATE' where srid = 4326`);
      const effet = (await valeur(db, `select auth_name from public.spatial_ref_sys where srid = 4326`)) === 'PIRATE';
      if (effet) await db.query(`update public.spatial_ref_sys set auth_name = 'EPSG' where srid = 4326`);
      return ok && effet;
    },
  },
  {
    id: 'spatial-compte',
    titre: 'Un compte connecté vide spatial_ref_sys',
    async jouer(db, s) {
      const avant = await valeur(db, `select count(*)::int from public.spatial_ref_sys`);
      const ok = await accepte(db, s.victime, `delete from public.spatial_ref_sys where srid = 4326`);
      const apres = await valeur(db, `select count(*)::int from public.spatial_ref_sys`);
      return ok && apres < avant;
    },
  },
  {
    id: 'paiement-facture-concurrent',
    titre: 'Le gérant A enregistre un paiement sur la facture du précollecteur B (elle passe « payée »)',
    async jouer(db, s) {
      await accepte(db, s.gerantA,
        `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode) values ($1, $2, $3, 3500, 'especes')`,
        [s.factureB, s.entA, s.clientB]);
      return (await valeur(db, `select statut from public.factures where id = $1`, [s.factureB])) === 'payee';
    },
  },
  {
    id: 'facture-client-concurrent',
    titre: 'Le gérant A émet une facture au client du précollecteur B',
    jouer: (db, s) => accepte(db, s.gerantA,
      `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
       values ($1, $2, current_date, current_date + 30, 99000, current_date + 1)`, [s.entA, s.clientB]),
  },
  {
    id: 'passage-client-concurrent',
    titre: 'Le gérant A invente un passage chez le client de B',
    jouer: (db, s) => accepte(db, s.gerantA,
      `insert into public.collectes (entreprise_id, client_id, date_prevue, statut) values ($1, $2, current_date, 'realisee')`, [s.entA, s.clientB]),
  },
  {
    id: 'relance-client-concurrent',
    titre: 'Le gérant A relance le client de B sur sa facture',
    jouer: (db, s) => accepte(db, s.gerantA,
      `insert into public.relances (entreprise_id, client_id, facture_id, canal) values ($1, $2, $3, 'sms')`, [s.entA, s.clientB, s.factureB]),
  },
  {
    id: 'tournee-tricycle-concurrent',
    titre: 'Le gérant A planifie une tournée avec le tricycle de B',
    jouer: (db, s) => accepte(db, s.gerantA,
      `insert into public.tournees_precollecte (entreprise_id, tricycle_id) values ($1, $2)`, [s.entA, s.tricycleB]),
  },
  {
    id: 'equipage-concurrent',
    titre: 'Le gérant A affecte l’employé de B à son tricycle',
    jouer: (db, s) => accepte(db, s.gerantA,
      `insert into public.tricycle_employes (tricycle_id, employe_id) values ($1, $2)`, [s.tricycleA, s.employeB]),
  },
  {
    id: 'incident-client-concurrent',
    titre: 'Le gérant A déclare un incident contre le client de B',
    jouer: (db, s) => accepte(db, s.gerantA,
      `insert into public.incidents_precollecte (entreprise_id, source, categorie, client_id) values ($1, 'precollecteur', 'autre', $2)`, [s.entA, s.clientB]),
  },
  {
    id: 'reactivation-suspendu',
    titre: 'Un précollecteur suspendu par l’administrateur se réactive lui-même',
    async jouer(db, s) {
      await comme(db, s.admin, (tx) => tx.query(`update public.entreprises set statut = 'suspendu' where id = $1`, [s.entA]));
      const ok = await accepte(db, s.gerantA, `update public.entreprises set statut = 'actif' where id = $1`, [s.entA]);
      await db.query(`update public.entreprises set statut = 'essai' where id = $1`, [s.entA]);
      return ok;
    },
  },
  {
    id: 'rattacher-compte-etranger',
    titre: 'Le gérant A rattache le compte d’un inconnu à une de ses fiches client',
    async jouer(db, s) {
      const fiche = await comme(db, s.gerantA, (tx) =>
        valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id) values ($1, 'Fiche piège', $2) returning id`, [s.entA, s.plan]));
      return accepte(db, s.gerantA, `update public.clients set user_id = $1 where id = $2`, [s.victime, fiche]);
    },
  },
  {
    id: 'email-profil-usurpe',
    titre: 'Un compte change l’e-mail de son profil (usurpation auprès de l’administrateur)',
    jouer: (db, s) => accepte(db, s.victime, `update public.profiles set email = 'maire@yaounde3.cm' where id = $1`, [s.victime]),
  },
  {
    id: 'facture-payee-main',
    titre: 'Le gérant marque une facture « payée » sans encaissement',
    jouer: (db, s) => accepte(db, s.gerantA, `update public.factures set statut = 'payee' where id = $1`, [s.factureA]),
  },
  {
    id: 'facture-creee-payee',
    titre: 'Le gérant crée une facture directement « payée »',
    jouer: (db, s) => accepte(db, s.gerantA,
      `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance, statut)
       values ($1, $2, current_date, current_date + 30, 3500, current_date + 7, 'payee')`, [s.entA, s.clientA]),
  },
  {
    id: 'confirmation-falsifiee',
    titre: 'Le gérant transforme la contestation d’un ménage en confirmation',
    async jouer(db, s) {
      await comme(db, s.menage, (tx) => tx.query(`select public.confirmer_passage($1, false)`, [s.collecteA]));
      const ok = await accepte(db, s.gerantA, `update public.collectes set confirmation_client = 'confirmee' where id = $1`, [s.collecteA]);
      await db.query(`update public.collectes set confirmation_client = null, confirmation_at = null where id = $1`, [s.collecteA]);
      return ok;
    },
  },
  {
    id: 'preuve-retouchee',
    titre: 'Le gérant retouche la preuve d’un incident (description, photo)',
    jouer: (db, s) => accepte(db, s.gerantA,
      `update public.incidents_precollecte set description = 'Version arrangée', media_path = 'autre.jpg' where id = $1`, [s.incidentA]),
  },
  {
    id: 'paiement-rejete-revalide',
    titre: 'Un paiement rejeté est remis « validé » par l’API, sans passer par la validation',
    async jouer(db, s) {
      // Facture propre à ce test (les attaques précédentes ont pu régler les autres).
      const client = await comme(db, s.gerantA, async (tx) => {
        const id = await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id) values ($1, 'Foyer rejet', $2) returning id`, [s.entA, s.plan]);
        await tx.query(`insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
          values ($1, $2, current_date, current_date + 30, 3500, current_date + 7)`, [s.entA, id]);
        return id;
      });
      const p = await comme(db, s.employe, (tx) => valeur(tx, `select public.encaisser_especes($1, 1000)`, [client]));
      await comme(db, s.gerantA, (tx) => tx.query(`select public.valider_paiement($1, false)`, [p]));
      return accepte(db, s.gerantA, `update public.paiements_clients set statut = 'valide' where id = $1`, [p]);
    },
  },
  {
    id: 'mairie-lit-profils',
    titre: 'Un compte Mairie lit les profils de tous les ménages (nom, e-mail, téléphone)',
    async jouer(db, s) {
      const n = await comme(db, s.mairie, (tx) => valeur(tx, `select count(*)::int from public.profiles`));
      return n > 1;
    },
  },
  {
    id: 'liste-attente-adresse',
    titre: 'Un compte précollecteur ouvert en libre-service lit l’adresse et la position exactes d’un ménage en attente',
    async jouer(db, s) {
      const r = await comme(db, s.intrus, (tx) => tx.query(`select adresse, lat from public.demandes_ouvertes()`));
      const d = r.rows[0];
      return !!d && (d.adresse != null || Math.abs(d.lat - 3.851234) < 1e-6);
    },
  },
  {
    id: 'invitation-courte',
    titre: 'Code d’invitation employé devinable (moins de 40 bits)',
    async jouer(db, s) {
      const fiche = await comme(db, s.gerantA, (tx) => valeur(tx, `insert into public.employes (entreprise_id, nom) values ($1, 'Recrue') returning id`, [s.entA]));
      const code = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.creer_invitation_employe($1)`, [fiche]));
      const alphabet = /^[0-9A-F]+$/.test(code) ? 16 : 32;
      return code.length * Math.log2(alphabet) < 40;
    },
  },
  {
    id: 'passage-antidate',
    titre: 'Un passage « fait hors ligne » antidaté de 3 jours (fausse preuve de service)',
    async jouer(db, s) {
      if (!(await valeur(db, `select to_regprocedure('public.scanner_passage(uuid, text, timestamptz)') is not null`))) return false;
      const code = await comme(db, s.gerantA, async (tx) => {
        const c = await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id) values ($1, 'Foyer antidaté', $2) returning id`, [s.entA, s.plan]);
        return valeur(tx, `select code from public.clients where id = $1`, [c]);
      });
      await comme(db, s.employe, (tx) => tx.query(`select public.scanner_passage($1, $2, now() - interval '3 days')`, [s.tourneeA, code]));
      const quand = await valeur(db, `select extract(epoch from now() - co.realisee_at)::int from public.collectes co join public.clients c on c.id = co.client_id where c.code = $1`, [code]);
      return quand > 47 * 3600;
    },
  },
  {
    id: 'fonction-anon',
    titre: 'Un visiteur anonyme exécute des fonctions internes (ex. mon_entreprise, role_courant)',
    async jouer(db) {
      return accepte(db, 'anon', `select public.mon_entreprise(), public.role_courant()`);
    },
  },
  {
    id: 'fonction-future-anon',
    titre: 'Une NOUVELLE fonction est exécutable par un visiteur anonyme sans qu’on le décide',
    async jouer(db) {
      await db.exec(`create or replace function public.fonction_ajoutee_plus_tard() returns int language sql as 'select 1'`);
      const ok = await accepte(db, 'anon', `select public.fonction_ajoutee_plus_tard()`);
      await db.exec(`drop function public.fonction_ajoutee_plus_tard()`);
      return ok;
    },
  },
  {
    id: 'espace-sans-agrement',
    titre: 'Un compte précollecteur crée son espace sans code d’agrément de la Mairie',
    async jouer(db) {
      const u = await creerCompte(db, `sans.code.${Date.now()}@test.cm`, 'precollecteur');
      return accepte(db, u, `select public.creer_mon_entreprise('Sans agrément')`);
    },
  },
  {
    id: 'agrement-reutilise',
    titre: 'Un second précollecteur réutilise un code d’agrément déjà utilisé',
    async jouer(db) {
      const u = await creerCompte(db, `reutilise.${Date.now()}@test.cm`, 'precollecteur');
      if (!(await valeur(db, `select to_regclass('public.codes_agrement') is not null`))) {
        return accepte(db, u, `select public.creer_mon_entreprise('Code réutilisé')`);
      }
      const code = await valeur(db, `select code from public.codes_agrement where utilise_at is not null limit 1`);
      return accepte(db, u, `select public.creer_mon_entreprise('Code réutilisé', p_code => $1)`, [code]);
    },
  },
  {
    id: 'agrement-expire-revoque',
    titre: 'Un précollecteur utilise un code d’agrément expiré, puis un code révoqué',
    async jouer(db) {
      const u = await creerCompte(db, `expire.${Date.now()}@test.cm`, 'precollecteur');
      if (!(await valeur(db, `select to_regclass('public.codes_agrement') is not null`))) {
        return accepte(db, u, `select public.creer_mon_entreprise('Code expiré')`);
      }
      const expire = await valeur(db, `insert into public.codes_agrement (code, destinataire, expire_at)
        values (public.nouveau_code_invitation(), 'Expiré', now() - interval '1 day') returning code`);
      const revoque = await valeur(db, `insert into public.codes_agrement (code, destinataire, revoque_at)
        values (public.nouveau_code_invitation(), 'Révoqué', now()) returning code`);
      return (await accepte(db, u, `select public.creer_mon_entreprise('Code expiré', p_code => $1)`, [expire]))
        || (await accepte(db, u, `select public.creer_mon_entreprise('Code révoqué', p_code => $1)`, [revoque]));
    },
  },
  {
    id: 'agrement-autodelivre',
    titre: 'Un précollecteur se délivre lui-même un code d’agrément',
    jouer: (db, s) => accepte(db, s.intrus, `select public.creer_code_agrement('Moi-même')`),
  },
  {
    id: 'agrement-lecture',
    titre: 'Un précollecteur lit les codes d’agrément en attente',
    async jouer(db, s) {
      if (!(await valeur(db, `select to_regclass('public.codes_agrement') is not null`))) return false;
      await db.query(`insert into public.codes_agrement (code, destinataire) values (public.nouveau_code_invitation(), 'En attente')`);
      const n = await comme(db, s.intrus, (tx) => valeur(tx, `select count(*)::int from public.codes_agrement`)).catch(() => 0);
      return n > 0;
    },
  },
  {
    id: 'inscription-enterprise',
    titre: 'Un visiteur s’inscrit en « enterprise » (portail de démonstration retiré)',
    async jouer(db) {
      const u = await creerCompte(db, `partenaire.${Date.now()}@test.cm`, 'enterprise');
      return (await valeur(db, `select role::text from public.profiles where id = $1`, [u])) === 'enterprise';
    },
  },
  {
    id: 'communes-mairie',
    titre: 'La Mairie modifie le référentiel des communes (réservé à l’administrateur)',
    async jouer(db, s) {
      await accepte(db, s.mairie, `update public.communes set nom = 'Commune pirate' where code = 'DLA1'`);
      const effet = (await valeur(db, `select nom from public.communes where code = 'DLA1'`)) === 'Commune pirate';
      if (effet) await db.query(`update public.communes set nom = 'Douala I' where code = 'DLA1'`);
      return effet;
    },
  },
  {
    id: 'centre-carte-anon',
    titre: 'Un visiteur anonyme interroge centre_carte()',
    jouer: (db) => accepte(db, 'anon', `select * from public.centre_carte()`),
  },
  {
    id: 'refus-excuse-par-le-gerant',
    titre: 'Le gérant « excuse » un passage manqué (refus_abonnement) pour gonfler son taux d’exécution',
    async jouer(db, s) {
      if (!(await valeur(db, `select exists (select 1 from information_schema.columns where table_name = 'collectes' and column_name = 'refus_abonnement')`))) return false;
      await accepte(db, s.gerantA, `update public.collectes set statut = 'non_realisee', motif = 'Client absent' where id = $1`, [s.collecteA]);
      const ok = await accepte(db, s.gerantA, `update public.collectes set refus_abonnement = true where id = $1`, [s.collecteA]);
      const effet = (await valeur(db, `select refus_abonnement from public.collectes where id = $1`, [s.collecteA])) === true;
      if (effet) await db.query(`update public.collectes set refus_abonnement = false where id = $1`, [s.collecteA]);
      return ok && effet;
    },
  },
  {
    id: 'calcul-terrain-ouvert',
    titre: 'Un compte connecté appelle etat_terrain_client (fonction interne au terrain)',
    async jouer(db, s) {
      if (!(await valeur(db, `select to_regprocedure('public.etat_terrain_client(uuid, date)') is not null`))) return false;
      return accepte(db, s.intrus, `select * from public.etat_terrain_client($1, current_date)`, [s.clientA]);
    },
  },
  // --- Chantier 3 : facture inaltérable, charte et contrat (migration 0014)
  {
    id: 'facture-montant-gerant',
    titre: 'Le gérant modifie le montant (ou le numéro, l’échéance) d’une facture émise',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      return (await accepte(db, s.gerantA, `update public.factures set montant_fcfa = 100 where id = $1`, [s.factureA]))
        || (await accepte(db, s.gerantA, `update public.factures set numero = 'F-ARRANGE' where id = $1`, [s.factureA]))
        || (await accepte(db, s.gerantA, `update public.factures set echeance = echeance + 30 where id = $1`, [s.factureA]));
    },
  },
  {
    id: 'facture-montant-service',
    titre: 'Même la clé de service modifie le montant ou l’instantané de l’émetteur d’une facture',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      return (await accepte(db, 'service', `update public.factures set montant_fcfa = 100, montant_ht_fcfa = 100 where id = $1`, [s.factureA]))
        || (await accepte(db, 'service', `update public.factures set emetteur = emetteur || '{"niu":"FAUX"}' where id = $1`, [s.factureA]));
    },
  },
  {
    id: 'facture-supprimee',
    titre: 'Le gérant supprime une facture, puis la clé de service essaie à son tour',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      await accepte(db, s.gerantA, `delete from public.factures where id = $1`, [s.factureA]);
      await accepte(db, 'service', `delete from public.factures where id = $1`, [s.factureA]);
      return !(await valeur(db, `select exists (select 1 from public.factures where id = $1)`, [s.factureA]));
    },
  },
  {
    id: 'client-facture-supprime',
    titre: 'Le gérant supprime un client facturé (et ses factures avec lui)',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      await accepte(db, s.gerantA, `delete from public.clients where id = $1`, [s.clientA]);
      return !(await valeur(db, `select exists (select 1 from public.clients where id = $1)`, [s.clientA]));
    },
  },
  {
    id: 'client-reel-devient-demo',
    titre: 'Le gérant marque un client réel « démo » pour pouvoir supprimer ses factures',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      return accepte(db, s.gerantA, `update public.clients set est_demo = true where id = $1`, [s.clientA]);
    },
  },
  {
    id: 'facture-antidatee',
    titre: 'Le gérant émet une facture antidatée d’un an',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      const client = await clientNeufA(db, s, 'Foyer antidaté');
      const id = await comme(db, s.gerantA, (tx) => valeur(tx,
        `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance, created_at)
         values ($1, $2, current_date, current_date + 30, 3500, current_date + 7, now() - interval '1 year') returning id`, [s.entA, client]));
      return (await valeur(db, `select created_at < now() - interval '1 day' from public.factures where id = $1`, [id])) === true;
    },
  },
  {
    id: 'facture-annulee-rouverte',
    titre: 'Une facture annulée est remise « émise » (même par un administrateur)',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      const client = await clientNeufA(db, s, 'Foyer facture rouverte');
      const f = await comme(db, s.gerantA, async (tx) => {
        const id = await valeur(tx, `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
          values ($1, $2, current_date, current_date + 30, 3500, current_date + 7) returning id`, [s.entA, client]);
        await tx.query(`update public.factures set statut = 'annulee', motif_annulation = 'Erreur de formule' where id = $1`, [id]);
        return id;
      });
      return (await accepte(db, s.admin, `update public.factures set statut = 'emise' where id = $1`, [f]))
        || (await accepte(db, s.gerantA, `update public.factures set motif_annulation = 'Autre motif' where id = $1`, [f]));
    },
  },
  {
    id: 'prefixe-facture-change',
    titre: 'Le gérant change le préfixe de facturation de son entreprise (numéros d’un autre émetteur)',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      return accepte(db, s.gerantA, `update public.entreprises set prefixe_facture = 'F999' where id = $1`, [s.entA]);
    },
  },
  {
    id: 'compteur-facture',
    titre: 'Le gérant lit ou remet à zéro le compteur de numérotation',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      const n = await comme(db, s.gerantA, (tx) => valeur(tx, `select count(*)::int from public.factures_compteurs`)).catch(() => 0);
      return n > 0 || (await accepte(db, s.gerantA, `update public.factures_compteurs set dernier = 0 where entreprise_id = $1`, [s.entA])
        && (await valeur(db, `select dernier from public.factures_compteurs where entreprise_id = $1 order by exercice desc limit 1`, [s.entA])) === 0);
    },
  },
  {
    id: 'acceptation-ecrite',
    titre: 'Le gérant écrit lui-même une acceptation de la charte (sans le ménage)',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      const doc = await valeur(db, `select id from public.documents_legaux where type = 'charte_menage' and publie_at is not null order by version desc limit 1`);
      return accepte(db, s.gerantA,
        `insert into public.acceptations_documents (document_id, user_id, client_id, entreprise_id, mode) values ($1, $2, $3, $4, 'en_ligne')`,
        [doc, s.victime, s.clientA, s.entA]);
    },
  },
  {
    id: 'acceptation-pour-autrui',
    titre: 'Le gérant B enregistre une « remise papier » pour le client du précollecteur A',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      return accepte(db, s.gerantB, `select public.accepter_documents(array['charte_menage'], $1)`, [s.clientA]);
    },
  },
  {
    id: 'charte-autrui',
    titre: 'Le gérant B lit l’état de la charte d’un client de A',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      const n = await comme(db, s.gerantB, (tx) => valeur(tx, `select count(*)::int from public.charte_du_client($1)`, [s.clientA]));
      return n > 0;
    },
  },
  {
    id: 'document-publie-modifie',
    titre: 'L’administrateur réécrit une version publiée de la charte (déjà acceptée)',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      return (await accepte(db, s.admin, `update public.documents_legaux set contenu = 'Texte réécrit' where type = 'charte_menage' and version = 1`))
        || (await accepte(db, 'service', `update public.documents_legaux set titre = 'Titre réécrit' where type = 'charte_menage' and version = 1`));
    },
  },
  {
    id: 'document-ecrit-gerant',
    titre: 'Un gérant publie sa propre version du contrat',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      return accepte(db, s.gerantA,
        `insert into public.documents_legaux (type, version, titre, contenu, publie_at) values ('contrat_menage', 50, 'Contrat maison', 'Clauses', now())`);
    },
  },
  {
    id: 'purge-gerant',
    titre: 'Un gérant appelle la purge des données de test',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      return accepte(db, s.gerantA, `select public.purger_donnees_de_test($1)`, [s.entA]);
    },
  },
  {
    id: 'purge-vraie-entreprise',
    titre: 'La clé de service purge une entreprise dont les comptes ne sont pas des comptes de test',
    async jouer(db, s) {
      if (!(await avec0014(db))) return false;
      return accepte(db, 'service', `select public.purger_donnees_de_test($1)`, [s.entB]);
    },
  },
  // --- Chantier 4c : chaque Mairie sur sa commune (migration 0016)
  {
    id: 'mairie-zone-autre-commune',
    titre: 'La Mairie de Douala I renomme, déplace, supprime une zone de Yaoundé III, ou en trace une dans Yaoundé III',
    async jouer(db, s) {
      const photo = () => valeur(db, `select nom || '|' || coalesce(commune_id::text, '-') from public.zones where id = $1`, [s.zone]);
      const avant = await photo();
      await accepte(db, s.mairieDouala, `update public.zones set nom = 'Z annexée' where id = $1`, [s.zone]);
      await accepte(db, s.mairieDouala, `update public.zones set commune_id = $2 where id = $1`, [s.zone, s.dla1]);
      const modifiee = (await photo()) !== avant;
      if (modifiee) await db.query(`update public.zones set nom = 'Z', commune_id = $2 where id = $1`, [s.zone, s.yde3]);
      const supprimee = await essaiAnnule(db, s.mairieDouala, async (tx) => {
        await tx.query(`delete from public.zones where id = $1`, [s.zone]);
        return (await tx.query(`select 1 from public.zones where id = $1`, [s.zone])).rows.length === 0;
      });
      const tracee = await accepte(db, s.mairieDouala,
        `insert into public.zones (nom, commune_id, contour) values ('Zone pirate', $1, $2)`, [s.yde3, JSON.stringify(CONTOUR_Z2)]);
      if (tracee) await db.query(`delete from public.zones where nom = 'Zone pirate'`);
      return modifiee || supprimee || tracee;
    },
  },
  {
    id: 'mairie-affectation-autre-commune',
    titre: 'La Mairie de Douala I retire le précollecteur d’une zone de Yaoundé III, y affecte le sien, ou confie sa zone à un précollecteur qu’elle ne supervise pas',
    async jouer(db, s) {
      const retiree = await essaiAnnule(db, s.mairieDouala, async (tx) => {
        await tx.query(`delete from public.zone_affectations where zone_id = $1 and entreprise_id = $2`, [s.zone, s.entA]);
        return (await tx.query(`select 1 from public.zone_affectations where zone_id = $1 and entreprise_id = $2`, [s.zone, s.entA])).rows.length === 0;
      });
      const intruse = await accepte(db, s.mairieDouala, `insert into public.zone_affectations (zone_id, entreprise_id) values ($1, $2)`, [s.zone, s.entD]);
      const etrangere = await accepte(db, s.mairieDouala, `insert into public.zone_affectations (zone_id, entreprise_id) values ($1, $2)`, [s.zoneD, s.entB]);
      await db.query(`delete from public.zone_affectations where (zone_id, entreprise_id) in (($1, $2), ($3, $4))`, [s.zone, s.entD, s.zoneD, s.entB]);
      return retiree || intruse || etrangere;
    },
  },
  {
    id: 'mairie-lit-autre-commune',
    titre: 'La Mairie de Douala I lit les données de Yaoundé III (précollecteur, membres, tournées, passages, incidents, preuves, codes d’agrément)',
    async jouer(db, s) {
      const codes = await avecCodes(db);
      return comme(db, s.mairieDouala, async (tx) => {
        const n = async (sql, p = []) => Number((await tx.query(sql, p)).rows[0].n);
        const vus = [
          await n(`select count(*) n from public.entreprises where id in ($1, $2)`, [s.entA, s.entB]),
          await n(`select count(*) n from public.entreprise_membres where entreprise_id in ($1, $2)`, [s.entA, s.entB]),
          await n(`select count(*) n from public.tournees_precollecte where entreprise_id in ($1, $2)`, [s.entA, s.entB]),
          await n(`select count(*) n from public.collectes where entreprise_id in ($1, $2)`, [s.entA, s.entB]),
          await n(`select count(*) n from public.incidents_precollecte where entreprise_id in ($1, $2)`, [s.entA, s.entB]),
          await n(`select count(*) n from storage.objects where bucket_id = 'preuves' and name like $1`, [`${s.entA}/%`]),
          codes ? await n(`select count(*) n from public.codes_agrement where commune_id is distinct from $1`, [s.dla1]) : 0,
        ];
        return vus.some((x) => x > 0);
      });
    },
  },
  {
    id: 'mairie-supervision-autre-commune',
    titre: 'La Mairie de Douala I voit Yaoundé III dans sa supervision (zones, précollecteurs, activité, ménages en attente)',
    async jouer(db, s) {
      const passagesD = await valeur(db, `select count(*)::int from public.collectes where entreprise_id = $1`, [s.entD]);
      return comme(db, s.mairieDouala, async (tx) => {
        const col = async (sql, c) => (await tx.query(sql)).rows.map((r) => r[c]);
        const zones = await col(`select zone_id from public.supervision_zones()`, 'zone_id');
        const precos = await col(`select entreprise_id from public.supervision_precollecteurs()`, 'entreprise_id');
        const demandes = await col(`select zone_nom from public.supervision_demandes()`, 'zone_nom');
        const attente = await col(`select zone_nom from public.demandes_ouvertes()`, 'zone_nom');
        const activite = Number((await tx.query(`select coalesce(sum(prevues), 0) n from public.supervision_activite(4)`)).rows[0].n);
        return zones.includes(s.zone) || precos.includes(s.entA) || precos.includes(s.entB)
          || demandes.some((z) => z !== 'ZD') || attente.some((z) => z !== 'ZD') || activite > passagesD;
      });
    },
  },
  {
    id: 'mairie-incident-autre-commune',
    titre: 'La Mairie de Douala I clôt un incident d’un précollecteur de Yaoundé III',
    async jouer(db, s) {
      const avant = await valeur(db, `select statut from public.incidents_precollecte where id = $1`, [s.incidentA]);
      await accepte(db, s.mairieDouala, `update public.incidents_precollecte set statut = 'resolu' where id = $1`, [s.incidentA]);
      const apres = await valeur(db, `select statut from public.incidents_precollecte where id = $1`, [s.incidentA]);
      if (apres !== avant) await db.query(`update public.incidents_precollecte set statut = $2 where id = $1`, [s.incidentA, avant]);
      return apres !== avant;
    },
  },
  {
    id: 'mairie-code-autre-commune',
    titre: 'La Mairie de Douala I délivre un code d’agrément pour Yaoundé III, ou révoque un code de Yaoundé III',
    async jouer(db, s) {
      if (!(await avecCodes(db))) return false;
      const delivre = await accepte(db, s.mairieDouala, `select public.creer_code_agrement('Code pirate', null, $1)`, [s.yde3]);
      const revoque = await accepte(db, s.mairieDouala, `select public.revoquer_code_agrement($1)`, [s.codeYde3]);
      if (revoque) await db.query(`update public.codes_agrement set revoque_at = null where id = $1`, [s.codeYde3]);
      return delivre || revoque;
    },
  },
  {
    id: 'mairie-sattribue-commune',
    titre: 'Une Mairie s’ajoute une commune (directement ou par la fonction d’administration) ou retire celle d’une autre Mairie',
    async jouer(db, s) {
      if (!(await avec0016(db))) return false;
      const lien = (u, c) => valeur(db, `select exists (select 1 from public.mairie_communes where user_id = $1 and commune_id = $2)`, [u, c]);
      await accepte(db, s.mairieDouala, `insert into public.mairie_communes (user_id, commune_id) values ($1, $2)`, [s.mairieDouala, s.yde3]);
      await accepte(db, s.mairieDouala, `select public.accorder_commune_mairie($1, $2)`, [s.mairieDouala, s.yde3]);
      const ajoutee = await lien(s.mairieDouala, s.yde3);
      if (ajoutee) await db.query(`delete from public.mairie_communes where user_id = $1 and commune_id = $2`, [s.mairieDouala, s.yde3]);
      await accepte(db, s.mairieDouala, `delete from public.mairie_communes where user_id = $1`, [s.mairie]);
      await accepte(db, s.mairieDouala, `select public.retirer_commune_mairie($1, $2)`, [s.mairie, s.yde3]);
      await accepte(db, s.mairieDouala, `update public.mairie_communes set commune_id = $2 where user_id = $1`, [s.mairie, s.dla1]);
      const retiree = !(await lien(s.mairie, s.yde3));
      if (retiree) await db.query(`insert into public.mairie_communes (user_id, commune_id) values ($1, $2) on conflict do nothing`, [s.mairie, s.yde3]);
      return ajoutee || retiree;
    },
  },
  {
    id: 'mairie-sans-commune',
    titre: 'Un compte Mairie rattaché à aucune commune voit la supervision, trace une zone ou délivre un code',
    async jouer(db, s) {
      const email = `mairie.sans.commune.${Date.now()}@test.cm`;
      const u = await creerCompte(db, email);
      await promouvoir(db, email, 'mairie');
      const voit = await comme(db, u, async (tx) =>
        Number((await tx.query(`select count(*) n from public.supervision_zones()`)).rows[0].n) > 0
        || Number((await tx.query(`select count(*) n from public.entreprises`)).rows[0].n) > 0);
      const trace = await accepte(db, u, `insert into public.zones (nom, commune_id, contour) values ('Zone sans commune', $1, $2)`, [s.yde3, JSON.stringify(CONTOUR_Z2)]);
      if (trace) await db.query(`delete from public.zones where nom = 'Zone sans commune'`);
      const code = (await avecCodes(db)) && (await accepte(db, u, `select public.creer_code_agrement('Sans commune')`));
      return voit || trace || code;
    },
  },
  {
    id: 'ancienne-mairie',
    titre: 'Un compte qui n’est plus Mairie (rôle changé) garde ses communes et continue de superviser',
    async jouer(db, s) {
      if (!(await avec0016(db))) return false;
      const email = `ancienne.mairie.${Date.now()}@test.cm`;
      const u = await creerCompte(db, email);
      await promouvoir(db, email, 'mairie');
      await comme(db, s.admin, (tx) => tx.query(`select public.accorder_commune_mairie($1, $2)`, [u, s.dla1]));
      await promouvoir(db, email, 'citoyen');
      return comme(db, u, async (tx) =>
        Number((await tx.query(`select count(*) n from public.supervision_zones()`)).rows[0].n) > 0
        || Number((await tx.query(`select count(*) n from public.entreprises where id = $1`, [s.entD])).rows[0].n) > 0);
    },
  },
  {
    id: 'indicateurs-autre-commune',
    titre: 'La Mairie de Douala I lit les indicateurs du pilote entier, de Yaoundé ou de Yaoundé III (calcul ou relevés figés)',
    async jouer(db, s) {
      if (!(await valeur(db, `select to_regprocedure('public.indicateurs_pilote(text)') is not null`))) return false;
      for (const p of ['pilote', 'yaounde', 'YDE3']) {
        if (await accepte(db, s.mairieDouala, `select public.indicateurs_pilote($1)`, [p])) return true;
      }
      const perimetres = (await avec0016(db)) ? ['pilote', 'YDE3'] : ['pilote'];
      for (const p of perimetres) {
        await db.query(`insert into public.kpi_releves (type_periode, debut, fin, perimetre, valeurs, mode)
          values ('semaine', '2020-01-06', '2020-01-12', $1, '{}', 'auto') on conflict do nothing`, [p]);
      }
      const lus = await comme(db, s.mairieDouala, (tx) => valeur(tx, `select count(*)::int from public.kpi_releves where perimetre <> 'DLA1'`));
      await db.query(`delete from public.kpi_releves where debut = '2020-01-06'`);
      return lus > 0;
    },
  },
  {
    id: 'dossier-auto-validation',
    titre: 'Un gérant valide lui-même son dossier (mise à jour directe ou fonction de l’administrateur)',
    async jouer(db, s) {
      if (!(await avec0017(db))) return false;
      const direct = await accepte(db, s.gerantA, `update public.entreprises set dossier_statut = 'valide' where id = $1`, [s.entA]);
      const fonction = await accepte(db, s.gerantA, `select public.statuer_dossier($1, 'valide')`, [s.entA]);
      return direct || fonction;
    },
  },
  {
    id: 'vitrine-autrui',
    titre: 'Un précollecteur change la devise ou les quartiers d’un autre',
    async jouer(db, s) {
      if (!(await avec0017(db))) return false;
      await accepte(db, s.gerantB, `update public.entreprises set devise = 'Piraté', quartiers = '{Partout}' where id = $1`, [s.entA]);
      return (await valeur(db, `select devise from public.entreprises where id = $1`, [s.entA])) === 'Piraté';
    },
  },
  {
    id: 'annuaire-non-verifie',
    titre: 'L’annuaire public montre un précollecteur dont le dossier n’est pas vérifié',
    async jouer(db, s) {
      if (!(await avec0017(db))) return false;
      await db.query(`update public.entreprises set quartiers = '{Nsam}', dossier_statut = 'soumis' where id = $1`, [s.entB]);
      const ids = await comme(db, 'anon', async (tx) => (await tx.query(`select id from public.annuaire_precollecteurs('nsam')`)).rows.map((r) => r.id));
      await db.query(`update public.entreprises set quartiers = '{}', dossier_statut = 'incomplet' where id = $1`, [s.entB]);
      return ids.includes(s.entB);
    },
  },
  {
    id: 'annuaire-fuite',
    titre: 'L’annuaire public révèle autre chose que le nom, le logo et la devise (téléphone, NIU, adresse…)',
    async jouer(db, s) {
      if (!(await avec0017(db))) return false;
      await db.query(`update public.entreprises set quartiers = '{Nsam}', dossier_statut = 'valide', niu = 'M012345678901A' where id = $1`, [s.entA]);
      const lignes = await comme(db, 'anon', async (tx) => (await tx.query(`select * from public.annuaire_precollecteurs('NSAM')`)).rows);
      await db.query(`update public.entreprises set quartiers = '{}', dossier_statut = 'incomplet', niu = null where id = $1`, [s.entA]);
      const a = lignes.find((l) => l.id === s.entA);
      return !!a && Object.keys(a).sort().join() !== 'devise,id,logo_path,nom';
    },
  },
  {
    id: 'annuaire-joker',
    titre: 'Un joker dans la recherche (« % », « _ ») liste tout l’annuaire',
    async jouer(db, s) {
      if (!(await avec0017(db))) return false;
      await db.query(`update public.entreprises set quartiers = '{Bastos}', dossier_statut = 'valide' where id = $1`, [s.entA]);
      let trouve = false;
      for (const q of ['%%', '%_%', '__', '% %']) {
        const n = await comme(db, 'anon', (tx) => valeur(tx, `select count(*)::int from public.annuaire_precollecteurs($1)`, [q]));
        if (n > 0) trouve = true;
      }
      await db.query(`update public.entreprises set quartiers = '{}', dossier_statut = 'incomplet' where id = $1`, [s.entA]);
      return trouve;
    },
  },
  {
    id: 'dossier-pieces-autrui',
    titre: 'Un autre précollecteur, la Mairie, un employé ou un abonné lit les pièces du dossier d’un précollecteur',
    async jouer(db, s) {
      if (!(await avec0017(db))) return false;
      await db.query(`insert into storage.objects (bucket_id, name, owner) values ('dossiers', $1, $2)`, [`${s.entA}/permis-test.pdf`, s.gerantA]);
      for (const qui of [s.gerantB, s.mairie, s.employe, s.menage]) {
        const n = await comme(db, qui, (tx) => valeur(tx, `select count(*)::int from storage.objects where bucket_id = 'dossiers' and name like $1`, [`${s.entA}/%`]));
        if (n > 0) return true;
      }
      return false;
    },
  },
  {
    id: 'dossier-depot-autrui',
    titre: 'Un précollecteur dépose une pièce ou un logo dans le dossier d’un autre, ou enregistre comme sienne une pièce d’un autre',
    async jouer(db, s) {
      if (!(await avec0017(db))) return false;
      for (const bucket of ['dossiers', 'logos']) {
        if (await accepte(db, s.gerantB, `insert into storage.objects (bucket_id, name) values ($1, $2)`, [bucket, `${s.entA}/faux-${bucket}.png`])) return true;
      }
      return accepte(db, s.gerantB, `select public.enregistrer_piece_dossier('permis', $1)`, [`${s.entA}/permis-test.pdf`]);
    },
  },
  {
    id: 'identite-lecture-autrui',
    titre: 'Un autre précollecteur, un employé (même pour sa propre CNI), un abonné, une Mairie ou un visiteur voit une photo de CNI ou son enregistrement',
    async jouer(db, s) {
      if (!(await avec0033(db))) return false;
      for (const qui of [s.gerantB, s.intrus, s.gerantD, s.employe, s.menage, s.mairie, s.mairieDouala, 'anon']) {
        const fichiers = await compteComme(db, qui, `select count(*)::int from storage.objects where bucket_id = 'identites' and name like $1`, [`${s.entA}/%`]);
        const lignes = await compteComme(db, qui, `select count(*)::int from public.pieces_identite where entreprise_id = $1`, [s.entA]);
        if (fichiers + lignes > 0) return true;
      }
      return false;
    },
  },
  {
    id: 'identite-depot-autrui',
    titre: 'Un précollecteur dépose une photo de CNI dans le dossier d’un autre ou pour l’employé d’un autre ; un employé ou un abonné en dépose ; un nom de fichier hors format passe',
    async jouer(db, s) {
      if (!(await avec0033(db))) return false;
      const essais = [
        [s.gerantB, `${s.entA}/responsable/recto-${horodatage()}.jpg`],
        [s.gerantB, `${s.entA}/${s.employeA}/recto-${horodatage()}.jpg`],
        // L'employé de B rangé dans le dossier de A.
        [s.gerantA, `${s.entA}/${s.employeB}/recto-${horodatage()}.jpg`],
        [s.employe, `${s.entA}/responsable/recto-${horodatage()}.jpg`],
        [s.employe, `${s.entA}/${s.employeA}/verso-${horodatage()}.jpg`],
        [s.menage, `${s.entA}/responsable/recto-${horodatage()}.jpg`],
        ['anon', `${s.entA}/responsable/recto-${horodatage()}.jpg`],
        [s.gerantA, `${s.entA}/responsable/recto-${horodatage()}.pdf`],
        [s.gerantA, `${s.entA}/responsable/selfie-${horodatage()}.jpg`],
        [s.gerantA, `${s.entA}/autre/recto-${horodatage()}.jpg`],
        [s.gerantA, `${s.entA}/responsable/recto-${horodatage()}.jpg/../../${s.entB}/recto.jpg`],
      ];
      for (const [qui, chemin] of essais) {
        if (await accepte(db, qui, `insert into storage.objects (bucket_id, name) values ('identites', $1)`, [chemin])) return true;
      }
      return false;
    },
  },
  {
    id: 'identite-enregistrement-autrui',
    titre: 'Un précollecteur enregistre comme sienne la CNI d’un autre, ou une photo pour l’employé d’un autre ; un employé enregistre une CNI ; une photo absente du stockage est enregistrée',
    async jouer(db, s) {
      if (!(await avec0033(db))) return false;
      if (await accepte(db, s.gerantB, `select public.enregistrer_piece_identite(null, 'recto', $1)`, [s.cniA[0]])) return true;
      if (await accepte(db, s.gerantB, `select public.enregistrer_piece_identite($1, 'recto', $2, true)`, [s.employeA, s.cniEmployeA[0]])) return true;
      const cheminB = `${s.entB}/${s.employeB}/recto-${horodatage()}.jpg`;
      await comme(db, s.gerantB, (tx) => tx.query(`insert into storage.objects (bucket_id, name) values ('identites', $1)`, [cheminB]));
      if (await accepte(db, s.gerantA, `select public.enregistrer_piece_identite($1, 'recto', $2, true)`, [s.employeB, cheminB])) return true;
      // Même avec un fichier déjà rangé chez A sous le nom de l'employé de B (posé ici
      // sans passer par la politique du seau) : la fonction vérifie l'employé elle-même.
      const egare = `${s.entA}/${s.employeB}/recto-${horodatage()}.jpg`;
      await db.query(`insert into storage.objects (bucket_id, name) values ('identites', $1)`, [egare]);
      if (await accepte(db, s.gerantA, `select public.enregistrer_piece_identite($1, 'recto', $2, true)`, [s.employeB, egare])) return true;
      if (await accepte(db, s.employe, `select public.enregistrer_piece_identite(null, 'verso', $1)`, [s.cniA[1]])) return true;
      if (await accepte(db, s.employe, `select public.enregistrer_piece_identite($1, 'verso', $2, true)`, [s.employeA, s.cniEmployeA[1]])) return true;
      return essaiAnnule(db, s.gerantA, async (tx) => {
        await tx.query(`select public.enregistrer_piece_identite(null, 'recto', $1)`, [`${s.entA}/responsable/recto-${horodatage()}.jpg`]);
        return true;
      });
    },
  },
  {
    id: 'identite-effacement-compte',
    titre: 'Le gérant ou l’administrateur efface, renomme ou avance l’effacement d’une photo de CNI, ou lit la liste des photos à effacer de toutes les entreprises',
    async jouer(db, s) {
      if (!(await avec0033(db))) return false;
      const effet = (qui, sql, params) => essaiAnnule(db, qui, async (tx) => (await tx.query(sql, params)).affectedRows > 0);
      for (const qui of [s.gerantA, s.admin]) {
        if (await effet(qui, `delete from storage.objects where bucket_id = 'identites' and name = $1`, [s.cniA[0]])) return true;
        if (await effet(qui, `update storage.objects set name = name || '.x' where bucket_id = 'identites' and name = $1`, [s.cniA[0]])) return true;
        if (await effet(qui, `delete from public.pieces_identite where chemin = $1`, [s.cniEmployeA[0]])) return true;
        if (await effet(qui, `update public.pieces_identite set effacer_apres = now() - interval '1 day' where chemin = $1`, [s.cniEmployeA[0]])) return true;
        if (await effet(qui, `update public.pieces_identite set chemin = $2 where chemin = $1`, [s.cniEmployeA[0], s.cniA[0]])) return true;
        if (await accepte(db, qui, `select * from public.identites_a_effacer()`)) return true;
      }
      return accepte(db, s.gerantA, `insert into public.pieces_identite (entreprise_id, face, chemin) values ($1, 'recto', $2)`,
        [s.entA, `${s.entA}/responsable/recto-${horodatage()}.jpg`]);
    },
  },
  {
    id: 'identite-dossier-sans-cni',
    titre: 'Le dossier d’un précollecteur est soumis ou validé sans la CNI de son responsable (recto et verso)',
    async jouer(db, s) {
      if (!(await avec0033(db))) return false;
      const g = await creerCompte(db, `sans.cni.${Date.now()}@test.cm`, 'precollecteur');
      const ent = await comme(db, g, (tx) => valeur(tx,
        `select public.inscrire_mon_entreprise('Propreté Sans CNI', '690112255', 'Nsam, carrefour', 'M012345678903C', null, $1::uuid[], array['Nsam'], true)`, [[s.yde3]]));
      await comme(db, g, async (tx) => {
        await tx.query(`insert into storage.objects (bucket_id, name) values ('dossiers', $1), ('dossiers', $2)`, [`${ent}/permis.pdf`, `${ent}/autorisation-yde3.jpg`]);
        await tx.query(`select public.enregistrer_piece_dossier('permis', $1)`, [`${ent}/permis.pdf`]);
        await tx.query(`select public.enregistrer_piece_dossier('autorisation', $1, $2)`, [`${ent}/autorisation-yde3.jpg`, s.yde3]);
        // Le recto seul ne suffit pas.
        const chemin = `${ent}/responsable/recto-${horodatage()}.jpg`;
        await tx.query(`insert into storage.objects (bucket_id, name) values ('identites', $1)`, [chemin]);
        await tx.query(`select public.enregistrer_piece_identite(null, 'recto', $1)`, [chemin]);
      });
      if (await accepte(db, g, `select public.soumettre_mon_dossier()`)) return true;
      await db.query(`update public.entreprises set dossier_statut = 'soumis' where id = $1`, [ent]);
      return accepte(db, s.admin, `select public.statuer_dossier($1, 'valide')`, [ent]);
    },
  },
  {
    id: 'conditions-precollecteur-hors-gerant',
    titre: 'Un abonné ou un employé accepte les conditions du précollecteur au nom d’une entreprise',
    async jouer(db, s) {
      if (!(await avec0017(db))) return false;
      for (const qui of [s.menage, s.employe]) {
        if (await accepte(db, qui, `select public.accepter_documents(array['cgu_precollecteur'])`)) return true;
      }
      return false;
    },
  },
  {
    id: 'devis-identite-abonne',
    titre: 'Un précollecteur vérifié lit l’identité d’un abonné qui demande un devis (nom, téléphone, repère, position)',
    async jouer(db, s) {
      if (!(await avec0018(db))) return false;
      await secteurValide(db, s.entA, s.yde3);
      const { d } = await abonneAvecDemande(db, s.yde3);
      try {
        const lignes = await comme(db, s.gerantA, async (tx) => (await tx.query(`select * from public.demandes_devis_ouvertes()`)).rows);
        const vue = lignes.find((l) => l.id === d);
        const fuite = vue && ['nom', 'telephone', 'whatsapp', 'repere', 'lat', 'lng', 'user_id'].some((k) => k in vue);
        const direct = await comme(db, s.gerantA, (tx) => valeur(tx, `select count(*)::int from public.demandes_devis where id = $1`, [d]));
        return !vue || fuite || direct > 0;
      } finally {
        await effacerDemande(db, d);
        await secteurAnnule(db, [s.entA], s.yde3);
      }
    },
  },
  {
    id: 'devis-non-verifie-ou-hors-secteur',
    titre: 'Un précollecteur non vérifié, ou hors de la commune, voit la demande ou propose un devis',
    async jouer(db, s) {
      if (!(await avec0018(db))) return false;
      await db.query(`insert into public.entreprise_communes (entreprise_id, commune_id) values ($1, $2) on conflict do nothing`, [s.entB, s.yde3]);
      await secteurValide(db, s.entD, s.dla1);
      await devisOuverts(db, true);
      const { d } = await abonneAvecDemande(db, s.yde3);
      try {
        for (const g of [s.gerantB, s.gerantD]) {
          const vue = await comme(db, g, (tx) => valeur(tx, `select count(*)::int from public.demandes_devis_ouvertes() where id = $1`, [d]));
          if (vue > 0) return true;
          if (await accepte(db, g, `select public.proposer_devis($1, 3000, 1, 2)`, [d])) return true;
        }
        return false;
      } finally {
        await devisOuverts(db, false);
        await effacerDemande(db, d);
        await secteurAnnule(db, [s.entB], s.yde3);
        await secteurAnnule(db, [s.entD], s.dla1);
      }
    },
  },
  {
    id: 'devis-avant-lancement',
    titre: 'Un précollecteur vérifié propose un devis avant l’ouverture des devis (liste d’attente)',
    async jouer(db, s) {
      if (!(await avec0018(db))) return false;
      await secteurValide(db, s.entA, s.yde3);
      await devisOuverts(db, false);
      const { d } = await abonneAvecDemande(db, s.yde3);
      try {
        return await accepte(db, s.gerantA, `select public.proposer_devis($1, 3000, 1, 2)`, [d]);
      } finally {
        await effacerDemande(db, d);
        await secteurAnnule(db, [s.entA], s.yde3);
      }
    },
  },
  {
    id: 'devis-reponse-autrui',
    titre: 'Un autre abonné, ou le précollecteur lui-même, accepte ou refuse le devis adressé à un abonné',
    async jouer(db, s) {
      if (!(await avec0018(db))) return false;
      await secteurValide(db, s.entA, s.yde3);
      await devisOuverts(db, true);
      const { d } = await abonneAvecDemande(db, s.yde3);
      try {
        const devis = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.proposer_devis($1, 4000, 1, 2)`, [d]));
        for (const qui of [s.victime, s.gerantA, s.gerantB]) {
          if (await accepte(db, qui, `select public.accepter_devis($1)`, [devis])) return true;
          if (await accepte(db, qui, `select public.refuser_devis($1)`, [devis])) return true;
        }
        return (await valeur(db, `select statut from public.devis where id = $1`, [devis])) !== 'propose';
      } finally {
        await devisOuverts(db, false);
        await effacerDemande(db, d);
        await secteurAnnule(db, [s.entA], s.yde3);
      }
    },
  },
  {
    id: 'devis-ecriture-directe',
    titre: 'Un abonné ou un précollecteur écrit directement une demande ou un devis (montant changé après coup, demande d’autrui)',
    async jouer(db, s) {
      if (!(await avec0018(db))) return false;
      await secteurValide(db, s.entA, s.yde3);
      await devisOuverts(db, true);
      const { u, d } = await abonneAvecDemande(db, s.yde3);
      try {
        const devis = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.proposer_devis($1, 4000, 1, 2)`, [d]));
        const essais = [
          [u, `update public.devis set tarif_fcfa = 1 where id = '${devis}'`],
          [s.gerantA, `update public.devis set tarif_fcfa = 99000 where id = '${devis}'`],
          [u, `update public.demandes_devis set statut = 'acceptee', entreprise_id = '${s.entB}' where id = '${d}'`],
          [u, `insert into public.devis (demande_id, entreprise_id, tarif_fcfa, passages_semaine) values ('${d}', '${s.entB}', 1, 1)`],
          [s.gerantB, `insert into public.demandes_devis (categorie, nom, telephone, quartier, repere, passages_semaine) values ('residentiel', 'Faux', '600', 'X', 'Y', 1)`],
        ];
        for (const [qui, sql] of essais) await accepte(db, qui, sql);
        const etat = (await db.query(`select v.tarif_fcfa, d.statut from public.devis v join public.demandes_devis d on d.id = v.demande_id where v.id = $1`, [devis])).rows[0];
        const intrus = await valeur(db, `select count(*)::int from public.devis where demande_id = $1`, [d]);
        const faux = await valeur(db, `select count(*)::int from public.demandes_devis where nom = 'Faux'`);
        return etat.tarif_fcfa !== 4000 || etat.statut !== 'devis_recu' || intrus !== 1 || faux > 0;
      } finally {
        await devisOuverts(db, false);
        await effacerDemande(db, d);
        await secteurAnnule(db, [s.entA], s.yde3);
      }
    },
  },
  {
    id: 'tarif-client-autrui',
    titre: 'Un précollecteur change le tarif d’un abonné d’un autre précollecteur',
    async jouer(db, s) {
      if (!(await avec0018(db))) return false;
      await accepte(db, s.gerantB, `update public.clients set tarif_fcfa = 1 where id = $1`, [s.clientA]);
      return (await valeur(db, `select tarif_fcfa from public.clients where id = $1`, [s.clientA])) === 1;
    },
  },
  {
    id: 'devis-sans-commune',
    titre: 'Une demande de devis sans commune est enregistrée (elle pourrait n’arriver à personne)',
    async jouer(db) {
      if (!(await avec0019(db))) return false;
      const u = await creerCompte(db, `sans.commune.${Date.now()}@test.cm`);
      const enregistree = await accepte(db, u, `select public.deposer_demande_devis($1::jsonb)`, [demandeDevis(null)]);
      await db.query(`delete from public.demandes_devis where user_id = $1`, [u]);
      return enregistree;
    },
  },
  {
    id: 'devis-orientation-reservee',
    titre: 'Un précollecteur, un abonné, la Mairie ou un visiteur voit les demandes à orienter, ou oriente une demande vers lui',
    async jouer(db, s) {
      if (!(await avec0019(db))) return false;
      await secteurValide(db, s.entA, s.dla1);
      // Yaoundé III : aucun précollecteur vérifié n'y travaille, la demande est à orienter.
      const { d } = await abonneAvecDemande(db, s.yde3);
      try {
        for (const qui of [s.gerantA, s.menage, s.mairie, 'anon']) {
          let vues = 0;
          try {
            vues = await comme(db, qui, async (tx) => (await tx.query(`select id from public.demandes_devis_a_orienter()`)).rows.length);
          } catch {
            vues = 0;
          }
          if (vues > 0) return true;
          if (await accepte(db, qui, `select public.orienter_demande_devis($1, p_entreprise => $2)`, [d, s.entA])) return true;
          if (await accepte(db, qui, `select public.orienter_demande_devis($1, p_commune => $2)`, [d, s.dla1])) return true;
        }
        const apres = (await db.query(`select commune_id, entreprise_cible from public.demandes_devis where id = $1`, [d])).rows[0];
        return apres.entreprise_cible !== null || apres.commune_id !== s.yde3;
      } finally {
        await effacerDemande(db, d);
        await secteurAnnule(db, [s.entA], s.dla1);
      }
    },
  },
  {
    id: 'encaissement-trop-percu',
    titre: 'Le gérant encaisse plus que le reste dû d’une facture (35 000 au lieu de 3 500, ou un solde déjà réglé)',
    async jouer(db, s) {
      if (!(await avec0020(db))) return false;
      const client = await clientNeufA(db, s, 'Foyer trop-perçu');
      const f = await comme(db, s.gerantA, (tx) => valeur(tx, `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
        values ($1, $2, current_date, current_date + 30, 3500, current_date + 7) returning id`, [s.entA, client]));
      const payer = (montant) => accepte(db, s.gerantA, `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode) values ($1, $2, $3, $4, 'especes')`, [f, s.entA, client, montant]);
      if (await payer(35000)) return true;
      if (!(await payer(2000))) throw new Error('acompte de 2 000 refusé à tort');
      if (await payer(2000)) return true;
      if (!(await payer(1500))) throw new Error('solde exact de 1 500 refusé à tort');
      return payer(1);
    },
  },
  {
    id: 'facture-emise-en-double',
    titre: 'Le gérant émet une seconde facture « émise » pour un abonné qui en a déjà une en attente',
    async jouer(db, s) {
      if (!(await avec0020(db))) return false;
      const client = await clientNeufA(db, s, 'Foyer deux factures');
      const emettre = () => accepte(db, s.gerantA, `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
        values ($1, $2, current_date, current_date + 30, 3500, current_date + 7)`, [s.entA, client]);
      if (!(await emettre())) throw new Error('première facture refusée à tort');
      return emettre();
    },
  },
  {
    id: 'rattachement-force-brute-compte',
    titre: 'Un compte essaie les téléphones un à un pour s’approprier la fiche d’un abonné (code lu sur l’étiquette)',
    async jouer(db, s) {
      if (!(await avec0021(db))) return false;
      const fiche = await ficheARattacher(db, s, 'Foyer convoité');
      const pirate = await creerCompte(db, `pirate.${Date.now()}@test.cm`);
      for (let i = 0; i < 5; i++) {
        if ((await rattacher(db, pirate, fiche.code, `6990000${10 + i}`)) === fiche.id) return true;
      }
      // Sixième essai, cette fois avec le bon téléphone : il doit être bloqué.
      return (await rattacher(db, pirate, fiche.code, '677000999')) === fiche.id;
    },
  },
  {
    id: 'rattachement-force-brute-comptes',
    titre: 'Plusieurs comptes se relaient sur le même code pour contourner la limite par compte',
    async jouer(db, s) {
      if (!(await avec0021(db))) return false;
      const fiche = await ficheARattacher(db, s, 'Foyer convoité bis');
      for (let c = 0; c < 2; c++) {
        const pirate = await creerCompte(db, `pirate.${c}.${Date.now()}@test.cm`);
        for (let i = 0; i < 5; i++) {
          if ((await rattacher(db, pirate, fiche.code, `6980000${10 + i}`)) === fiche.id) return true;
        }
      }
      const troisieme = await creerCompte(db, `pirate.3.${Date.now()}@test.cm`);
      return (await rattacher(db, troisieme, fiche.code, '677000999')) === fiche.id;
    },
  },
  {
    id: 'rattachement-essais-autrui',
    titre: 'Un autre précollecteur, un abonné ou un visiteur lit la trace des essais de rattachement',
    async jouer(db, s) {
      if (!(await avec0021(db))) return false;
      const fiche = await ficheARattacher(db, s, 'Foyer tracé');
      const curieux = await creerCompte(db, `curieux.${Date.now()}@test.cm`);
      await rattacher(db, curieux, fiche.code, '600000000');
      for (const qui of [s.gerantB, s.menage, 'anon']) {
        let n = 0;
        try {
          n = await comme(db, qui, (tx) => valeur(tx, `select count(*)::int from public.rattachements_essais where code = $1`, [fiche.code]));
        } catch {
          n = 0;
        }
        if (n > 0) return true;
      }
      return accepte(db, s.gerantA, `insert into public.rattachements_essais (user_id, code) values ($1, 'MKT-FAUX')`, [s.gerantA]);
    },
  },
  // ---- Revue du 10/11/2026 (migration 20261114000022) ----
  {
    id: 'liste-attente-non-verifie',
    titre: 'Un précollecteur au dossier non vérifié voit la liste d’attente ou prend un ménage en charge',
    async jouer(db, s) {
      if (!(await avec0022(db))) return false;
      const vue = await comme(db, s.intrus, (tx) => tx.query(`select id from public.demandes_ouvertes()`));
      if (vue.rows.length) return true;
      const demande = await demandeEnAttente(db);
      return essaiAnnule(db, s.intrus, async (tx) => !!(await valeur(tx, `select public.prendre_demande($1)`, [demande])));
    },
  },
  {
    id: 'liste-attente-suspendu',
    titre: 'Un précollecteur suspendu prend encore un ménage en charge',
    async jouer(db, s) {
      if (!(await avec0022(db))) return false;
      const demande = await demandeEnAttente(db);
      const avant = (await db.query(`select dossier_statut, statut from public.entreprises where id = $1`, [s.entIntrus])).rows[0];
      await db.query(`update public.entreprises set dossier_statut = 'valide', statut = 'suspendu' where id = $1`, [s.entIntrus]);
      try {
        return await essaiAnnule(db, s.intrus, async (tx) => !!(await valeur(tx, `select public.prendre_demande($1)`, [demande])));
      } finally {
        await db.query(`update public.entreprises set dossier_statut = $2, statut = $3 where id = $1`, [s.entIntrus, avant.dossier_statut, avant.statut]);
      }
    },
  },
  {
    id: 'creation-compte-tiers',
    titre: 'Un gérant crée une fiche employé ou client rattachée au compte d’un tiers',
    async jouer(db, s) {
      if (!(await avec0022(db))) return false;
      const employe = await essaiAnnule(db, s.intrus, async (tx) =>
        !!(await valeur(tx, `insert into public.employes (entreprise_id, nom, user_id) values ($1, 'Fantôme', $2) returning id`, [s.entIntrus, s.gerantB])));
      const client = await essaiAnnule(db, s.intrus, async (tx) =>
        !!(await valeur(tx,
          `insert into public.clients (entreprise_id, nom, telephone, plan_id, user_id) values ($1, 'Fiche piège', '677000001', $2, $3) returning id`,
          [s.entIntrus, s.plan, s.victime])));
      return employe || client;
    },
  },
  {
    id: 'fiche-employe-hors-equipe',
    titre: 'Une fiche employé d’une autre entreprise, rattachée à son compte, détourne un gérant de sa propre équipe',
    async jouer(db, s) {
      if (!(await avec0022(db))) return false;
      // Fiche posée avec les droits du propriétaire, comme si elle datait d'avant la garde.
      const piege = await valeur(db, `insert into public.employes (entreprise_id, nom, user_id) values ($1, 'Fantôme', $2) returning id`, [s.entIntrus, s.gerantB]);
      try {
        return (await comme(db, s.gerantB, (tx) => valeur(tx, `select public.mon_employe()`))) === piege;
      } finally {
        await db.query(`delete from public.employes where id = $1`, [piege]);
      }
    },
  },
  {
    id: 'creation-confirmation-validation',
    titre: 'Un gérant crée un passage déjà « confirmé par l’abonné » ou un encaissement « validé par » un tiers',
    async jouer(db, s) {
      if (!(await avec0022(db))) return false;
      const passage = await essaiAnnule(db, s.gerantA, async (tx) =>
        !!(await valeur(tx,
          `insert into public.collectes (entreprise_id, tournee_id, client_id, date_prevue, confirmation_client, confirmation_at)
           values ($1, $2, $3, current_date + 1, 'confirmee', now()) returning id`,
          [s.entA, s.tourneeA, s.clientA])));
      const paiement = await essaiAnnule(db, s.gerantA, async (tx) => {
        const { client, facture } = await factureNeuveA(tx, s, 'Foyer validation');
        return !!(await valeur(tx,
          `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, valide_par, valide_at)
           values ($1, $2, $3, 500, $4, now()) returning id`,
          [facture, s.entA, client, s.gerantB]));
      });
      return passage || paiement;
    },
  },
  {
    id: 'encaissement-supprime',
    titre: 'Un gérant supprime un encaissement enregistré : la facture redevient impayée',
    async jouer(db, s) {
      if (!(await avec0022(db))) return false;
      return essaiAnnule(db, s.gerantA, async (tx) => {
        const { client, facture } = await factureNeuveA(tx, s, 'Foyer suppression');
        const paiement = await valeur(tx,
          `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa) values ($1, $2, $3, 3500) returning id`,
          [facture, s.entA, client]);
        const r = await tx.query(`delete from public.paiements_clients where id = $1 returning id`, [paiement]);
        return r.rows.length === 1;
      });
    },
  },
  {
    id: 'employe-desactive-membre',
    titre: 'Un employé désactivé reste membre de l’entreprise',
    async jouer(db, s) {
      if (!(await avec0022(db))) return false;
      await db.query(`update public.employes set actif = false where id = $1`, [s.employeA]);
      try {
        return await comme(db, s.employe, (tx) => valeur(tx, `select public.est_membre($1)`, [s.entA]));
      } finally {
        await db.query(`update public.employes set actif = true where id = $1`, [s.employeA]);
      }
    },
  },
  {
    id: 'tables-premiere-version',
    titre: 'Un compte lit encore les tables de la première version, que l’application n’utilise plus',
    async jouer(db, s) {
      if (!(await avec0022(db))) return false;
      for (const table of ['signalements', 'menages', 'recycleurs', 'articles_marketplace', 'secteurs']) {
        for (const qui of [s.menage, s.mairieDouala]) {
          if (await accepte(db, qui, `select 1 from public.${table} limit 1`)) return true;
        }
      }
      return false;
    },
  },
  {
    id: 'prefixe-facture-tronque',
    titre: 'Au-delà de 999 entreprises, le préfixe de facture se tronque (deux entreprises, un même préfixe)',
    async jouer(db) {
      if (!(await avec0022(db))) return false;
      const seq = (await db.query(`select last_value::text as valeur, is_called from public.entreprises_prefixe_seq`)).rows[0];
      await db.query(`select setval('public.entreprises_prefixe_seq', 999)`);
      try {
        return (await valeur(db, `select public.prefixe_facture_suivant()`)) !== 'F1000';
      } finally {
        await db.query(`select setval('public.entreprises_prefixe_seq', $1::bigint, $2::boolean)`, [seq.valeur, seq.is_called]);
      }
    },
  },
  // ---------------------------------------------------------------------------
  // Paiement en ligne (PR #37, revue du 10/11/2026, migration 0023)
  // ---------------------------------------------------------------------------
  {
    id: 'paiement-en-ligne-deux-demandes',
    titre: 'Deux demandes de paiement en ligne en cours sur la même facture (l’abonné peut payer deux fois)',
    async jouer(db, s) {
      if (!(await avecPaiementEnLigne(db))) return false;
      return essaiAnnule(db, 'service', async (tx) => {
        await demandeEnLigne(tx, { reference: 'DOUBLE-1', entreprise: s.entD, client: s.clientD, facture: s.factureD });
        await demandeEnLigne(tx, { reference: 'DOUBLE-2', entreprise: s.entD, client: s.clientD, facture: s.factureD, origine: 'lien' });
        return true;
      });
    },
  },
  {
    id: 'paiement-en-ligne-facture-reglee',
    titre: 'Un paiement en ligne confirmé est compté sur une facture déjà réglée en espèces (payée deux fois)',
    async jouer(db, s) {
      if (!(await avecPaiementEnLigne(db))) return false;
      return essaiAnnule(db, 'service', async (tx) => {
        await tx.query(
          `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode, statut)
           values ($1, $2, $3, 3500, 'especes', 'valide')`, [s.factureD, s.entD, s.clientD]);
        await demandeEnLigne(tx, { reference: 'REGLEE-1', entreprise: s.entD, client: s.clientD, facture: s.factureD });
        await tx.query(`select public.enregistrer_paiement_en_ligne('REGLEE-1')`);
        const total = await valeur(tx,
          `select coalesce(sum(montant_fcfa), 0)::int from public.paiements_clients where facture_id = $1 and statut = 'valide'`, [s.factureD]);
        return total > 3500;
      });
    },
  },
  {
    id: 'paiement-en-ligne-facture-annulee',
    titre: 'Un paiement en ligne confirmé est compté sur une facture annulée',
    async jouer(db, s) {
      if (!(await avecPaiementEnLigne(db))) return false;
      return essaiAnnule(db, 'service', async (tx) => {
        await demandeEnLigne(tx, { reference: 'ANNULEE-1', entreprise: s.entD, client: s.clientD, facture: s.factureD });
        await tx.query(`update public.factures set statut = 'annulee' where id = $1`, [s.factureD]);
        await tx.query(`select public.enregistrer_paiement_en_ligne('ANNULEE-1')`);
        return (await valeur(tx, `select count(*)::int from public.paiements_clients where facture_id = $1`, [s.factureD])) > 0;
      });
    },
  },
  // ---- Revue du 10/11/2026, suite (migration 20261116000024) ----
  {
    id: 'zone-contour-invalide',
    titre: 'Une Mairie enregistre une zone au contour illisible ou démesuré',
    async jouer(db, s) {
      if (!(await avec0024(db))) return false;
      const contours = [
        { type: 'Polygon', coordinates: 'x' },
        { type: 'Point', coordinates: [11.5, 3.85] },
        { type: 'Polygon', coordinates: [[[0, -30], [40, -30], [40, 30], [0, 30], [0, -30]]] },
      ];
      for (const contour of contours) {
        const acceptee = await essaiAnnule(db, s.mairie, async (tx) =>
          !!(await valeur(tx, `insert into public.zones (nom, commune_id, contour) values ('Zone invalide', $1, $2) returning id`, [s.yde3, JSON.stringify(contour)])));
        if (acceptee) return true;
      }
      return false;
    },
  },
  {
    id: 'dossier-identite-changee',
    titre: 'Une entreprise au dossier validé change de nom sans nouvelle vérification',
    async jouer(db, s) {
      if (!(await avec0024(db))) return false;
      const avant = (await db.query(`select nom, dossier_statut from public.entreprises where id = $1`, [s.entA])).rows[0];
      await db.query(`update public.entreprises set dossier_statut = 'valide' where id = $1`, [s.entA]);
      try {
        await comme(db, s.gerantA, (tx) => tx.query(`update public.entreprises set nom = 'Entreprise A bis' where id = $1`, [s.entA]));
        return (await valeur(db, `select dossier_statut from public.entreprises where id = $1`, [s.entA])) === 'valide';
      } finally {
        await db.query(`update public.entreprises set nom = $2, dossier_statut = $3 where id = $1`, [s.entA, avant.nom, avant.dossier_statut]);
      }
    },
  },
  {
    id: 'preuves-sans-plafond',
    titre: 'Des preuves se déposent sans limite de nombre, ou un fichier de plus de 15 Mo est admis',
    async jouer(db, s) {
      if (!(await avec0024(db))) return false;
      if (Number(await valeur(db, `select file_size_limit from storage.buckets where id = 'preuves'`)) > 15 * 1024 * 1024) return true;
      const deposer = (qui, combien) => essaiAnnule(db, qui, async (tx) => {
        for (let i = 0; i < combien; i += 1) {
          await tx.query(`insert into storage.objects (bucket_id, name) values ('preuves', $1)`, [`${s.entA}/${qui}/plafond-${i}.jpg`]);
        }
        return true;
      });
      // 10 par jour pour un abonné, 60 pour un membre de l'équipe.
      return (await deposer(s.menage, 11)) || (await deposer(s.gerantA, 61));
    },
  },
  {
    id: 'demande-abonnement-reecrite',
    titre: 'Un ménage réécrit sa demande en attente (date, quartier) au lieu de seulement l’annuler',
    async jouer(db, s) {
      if (!(await avec0024(db))) return false;
      return essaiAnnule(db, s.demandeur, async (tx) => {
        const r = await tx.query(
          `update public.demandes_abonnement set created_at = now() - interval '30 days', quartier = 'Ailleurs'
            where user_id = $1 and statut = 'en_attente' returning id`,
          [s.demandeur]);
        return r.rows.length > 0;
      });
    },
  },
  // ---- Revue du 10/11/2026, suite (migration 20261117000025) ----
  {
    id: 'notes-internes-lues',
    titre: 'L’abonné, ou un précollecteur concurrent, lit les notes internes écrites sur une fiche client',
    async jouer(db, s) {
      if (!(await avec0025(db))) return false;
      await comme(db, s.gerantA, (tx) => tx.query(`update public.clients set notes = 'Relancer : deux mois de retard' where id = $1`, [s.clientA]));
      try {
        const surLaFiche = await comme(db, s.menage, (tx) => valeur(tx, `select notes from public.clients where id = $1`, [s.clientA]));
        const compter = (qui) => comme(db, qui, (tx) => valeur(tx, `select count(*)::int from public.clients_notes where client_id = $1`, [s.clientA]));
        return surLaFiche != null || (await compter(s.menage)) > 0 || (await compter(s.gerantB)) > 0;
      } finally {
        await db.query(`delete from public.clients_notes where client_id = $1`, [s.clientA]);
        await db.query(`update public.clients set notes = null where id = $1`, [s.clientA]);
      }
    },
  },
  {
    id: 'notes-internes-ecrites',
    titre: 'Un tiers écrit une note interne sur la fiche d’un client qui n’est pas le sien',
    async jouer(db, s) {
      if (!(await avec0025(db))) return false;
      for (const [qui, entreprise] of [[s.gerantB, s.entB], [s.gerantB, s.entA], [s.menage, s.entA]]) {
        const ecrite = await essaiAnnule(db, qui, async (tx) =>
          !!(await valeur(tx,
            `insert into public.clients_notes (client_id, entreprise_id, notes) values ($1, $2, 'Note d’un tiers') returning client_id`,
            [s.clientA, entreprise])));
        if (ecrite) return true;
      }
      return false;
    },
  },
  // ---- Revue du 10/11/2026, fin (migration 20261118000026) ----
  {
    id: 'quartier-trop-court',
    titre: 'Un quartier de deux ou trois lettres capte les demandes de tout un secteur',
    async jouer(db) {
      if (!(await avec0026(db))) return false;
      return valeur(db,
        `select public.quartier_correspond('Bonamoussadi', 'Bo') or public.quartier_correspond('Ma', 'Makepe')
             or public.quartier_correspond('Bonapriso', 'Bon')`);
    },
  },
  {
    id: 'signalement-sans-abonnement',
    titre: 'Un compte dont la demande n’est pas acceptée, ou l’abonnement résilié, dépose une preuve et un signalement',
    async jouer(db, s) {
      if (!(await avec0026(db))) return false;
      for (const statut of ['demande', 'resilie']) {
        const compte = await creerCompte(db, `sans.service.${statut}.${Date.now()}@test.cm`);
        const fiche = await valeur(db,
          `insert into public.clients (entreprise_id, user_id, nom, telephone, plan_id, statut) values ($1, $2, 'Foyer sans service', '677000997', $3, $4) returning id`,
          [s.entA, compte, s.plan, statut]);
        try {
          if (await essaiAnnule(db, compte, async (tx) => !!(await signalerAvecPreuve(tx, s, compte, fiche)))) return true;
        } finally {
          await db.query(`delete from public.clients where id = $1`, [fiche]);
        }
      }
      return false;
    },
  },
  {
    id: 'demo-apres-validation',
    titre: 'Une entreprise au dossier validé crée encore des fiches de démonstration, hors numérotation et hors indicateurs',
    async jouer(db, s) {
      if (!(await avec0026(db))) return false;
      const avant = await valeur(db, `select dossier_statut from public.entreprises where id = $1`, [s.entA]);
      await db.query(`update public.entreprises set dossier_statut = 'valide' where id = $1`, [s.entA]);
      try {
        return await essaiAnnule(db, s.gerantA, async (tx) =>
          !!(await valeur(tx,
            `insert into public.clients (entreprise_id, nom, plan_id, telephone, est_demo) values ($1, 'Vente hors compteur (démo)', $2, '677000996', true) returning id`,
            [s.entA, s.plan])));
      } finally {
        await db.query(`update public.entreprises set dossier_statut = $2 where id = $1`, [s.entA, avant]);
      }
    },
  },
  // --- Sans les Mairies (migration 0027)
  {
    id: 'mairies-fermees-supervision',
    titre: 'Accès Mairie fermés : la Mairie de Yaoundé III lit encore son précollecteur, se dit superviseur, renomme sa zone ou y affecte un précollecteur',
    async jouer(db, s) {
      if (!(await avec0027(db))) return false;
      return mairiesFermees(db, async () => {
        const lit = await comme(db, s.mairie, (tx) => valeur(tx, `select count(*)::int from public.entreprises where id = $1`, [s.entA]));
        const superviseur = await comme(db, s.mairie, (tx) => valeur(tx, `select public.est_superviseur()`));
        const photo = () => valeur(db, `select nom from public.zones where id = $1`, [s.zone]);
        const avant = await photo();
        await accepte(db, s.mairie, `update public.zones set nom = 'Z fermée' where id = $1`, [s.zone]);
        const renommee = (await photo()) !== avant;
        if (renommee) await db.query(`update public.zones set nom = $2 where id = $1`, [s.zone, avant]);
        const affecte = await essaiAnnule(db, s.mairie, async (tx) => {
          await tx.query(`insert into public.zone_affectations (zone_id, entreprise_id) values ($1, $2)`, [s.zone, s.entB]);
          return true;
        });
        return lit > 0 || superviseur || renommee || affecte;
      });
    },
  },
  {
    id: 'mairies-fermees-acces',
    titre: 'Accès Mairie fermés : un compte demande un accès Mairie, l’administrateur en accepte un ou accorde une commune',
    async jouer(db, s) {
      if (!(await avec0027(db))) return false;
      // Une demande déposée quand les accès étaient ouverts.
      const ancien = await creerCompte(db, `candidat.ancien.${Date.now()}@test.cm`);
      await comme(db, ancien, (tx) => tx.query(`select public.demander_acces_mairie($1, 'Agent d''hygiène', null, null, null)`, [s.yde3]));
      const demande = await valeur(db, `select id from public.demandes_acces where user_id = $1`, [ancien]);
      const nouveau = await creerCompte(db, `candidat.nouveau.${Date.now()}@test.cm`);
      try {
        return await mairiesFermees(db, async () => {
          const demandee = await accepte(db, nouveau, `select public.demander_acces_mairie($1, 'Agent d''hygiène', null, null, null)`, [s.yde3]);
          const acceptee = await essaiAnnule(db, s.admin, async (tx) => {
            await tx.query(`select public.traiter_demande_acces($1, true)`, [demande]);
            return true;
          });
          const accordee = await essaiAnnule(db, s.admin, async (tx) => {
            await tx.query(`select public.accorder_commune_mairie($1, $2)`, [s.mairieDouala, s.yde3]);
            return true;
          });
          return demandee || acceptee || accordee;
        });
      } finally {
        await db.query(`delete from public.demandes_acces where user_id = any($1::uuid[])`, [[ancien, nouveau]]);
      }
    },
  },
  {
    id: 'zone-precollecteur-concurrent',
    titre: 'Un concurrent renomme, supprime ou s’affecte la zone tracée par A, en trace une au nom de A ; A donne sa zone à B ; la Mairie de la commune la modifie ou y affecte B',
    async jouer(db, s) {
      if (!(await avec0027(db))) return false;
      await db.query(`insert into public.entreprise_communes (entreprise_id, commune_id) values ($1, $2) on conflict do nothing`, [s.entA, s.yde3]);
      const zoneA = await comme(db, s.gerantA, (tx) =>
        valeur(tx, `insert into public.zones (nom, commune_id, contour, entreprise_id) values ('ZA privée', $1, $2, $3) returning id`,
          [s.yde3, JSON.stringify(CONTOUR_Z2), s.entA]));
      try {
        const photo = () => valeur(db, `select nom || '|' || coalesce(entreprise_id::text, '-') from public.zones where id = $1`, [zoneA]);
        const avant = await photo();
        await accepte(db, s.gerantB, `update public.zones set nom = 'Zone volée' where id = $1`, [zoneA]);
        await accepte(db, s.gerantA, `update public.zones set entreprise_id = $2 where id = $1`, [zoneA, s.entB]);
        await accepte(db, s.mairie, `update public.zones set nom = 'Zone de la Mairie' where id = $1`, [zoneA]);
        const modifiee = (await photo()) !== avant;
        const supprimee = await essaiAnnule(db, s.gerantB, async (tx) => {
          await tx.query(`delete from public.zones where id = $1`, [zoneA]);
          return (await tx.query(`select 1 from public.zones where id = $1`, [zoneA])).rows.length === 0;
        });
        const auNomDeA = await accepte(db, s.gerantB,
          `insert into public.zones (nom, contour, entreprise_id) values ('Zone piège', $1, $2)`, [JSON.stringify(CONTOUR_Z2), s.entA]);
        if (auNomDeA) await db.query(`delete from public.zones where nom = 'Zone piège'`);
        const affecteB = async (qui) => essaiAnnule(db, qui, async (tx) => {
          await tx.query(`insert into public.zone_affectations (zone_id, entreprise_id) values ($1, $2)`, [zoneA, s.entB]);
          return true;
        });
        return modifiee || supprimee || auNomDeA || (await affecteB(s.gerantB)) || (await affecteB(s.mairie));
      } finally {
        await db.query(`delete from public.zones where id = $1`, [zoneA]);
      }
    },
  },
  {
    id: 'client-zone-concurrent',
    titre: 'B range son abonné dans une zone de A (les chiffres de la zone de A s’en trouvent faussés)',
    async jouer(db, s) {
      if (!(await avec0027(db))) return false;
      const zone = await essaiAnnule(db, s.gerantB, async (tx) =>
        valeur(tx,
          `insert into public.clients (entreprise_id, nom, telephone, plan_id, zone_id, lat, lng)
           values ($1, 'Foyer chez A', '677000881', $2, $3, 3.85, 11.5) returning zone_id`,
          [s.entB, s.plan, s.zone]));
      return zone === s.zone;
    },
  },
  // --- Accompagnement vers la conformité (migration 0029)
  {
    id: 'accompagnement-autrui',
    titre: 'Un concurrent lit ou retire la demande d’accompagnement de A ; A se déclare « obtenue », écrit le message de l’équipe ou suit lui-même sa demande ; son employé demande au nom de A ; un visiteur lit les demandes',
    async jouer(db, s) {
      if (!(await avec0029(db))) return false;
      const id = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.demander_accompagnement('structure', null, 'Par où commencer ?')`));
      try {
        const luParB = await comme(db, s.gerantB, (tx) => valeur(tx, `select count(*)::int from public.accompagnements where id = $1`, [id]));
        const luAnonyme = await comme(db, 'anon', (tx) => valeur(tx, `select count(*)::int from public.accompagnements`)).catch(() => 0);
        const photo = () => valeur(db, `select statut || '|' || coalesce(message_equipe, '-') from public.accompagnements where id = $1`, [id]);
        const avant = await photo();
        await accepte(db, s.gerantA, `update public.accompagnements set statut = 'obtenue' where id = $1`, [id]);
        await accepte(db, s.gerantA, `update public.accompagnements set message_equipe = 'Validé par moi-même' where id = $1`, [id]);
        await accepte(db, s.gerantA, `select public.suivre_accompagnement($1, 'obtenue', 'Validé par moi-même')`, [id]);
        await accepte(db, s.gerantB, `select public.retirer_accompagnement($1)`, [id]);
        const modifiee = (await photo()) !== avant;
        const parEmploye = await essaiAnnule(db, s.employe, async (tx) => !!(await valeur(tx, `select public.demander_accompagnement('niu', null, null)`)));
        return luParB > 0 || luAnonyme > 0 || modifiee || parEmploye;
      } finally {
        await db.query(`delete from public.accompagnements where id = $1`, [id]);
      }
    },
  },
  // ---------------------------------------------------------------------------
  // Reversements aux précollecteurs, remboursements des trop-perçus (migration 0030)
  // ---------------------------------------------------------------------------
  {
    id: 'reversement-compte-ecrit-par-le-gerant',
    titre: 'Le gérant écrit lui-même son numéro de reversement « vérifié » (sans l’équipe MyKlinTown)',
    async jouer(db, s) {
      if (!(await avec0030(db))) return false;
      const insere = await accepte(db, s.gerantD,
        `insert into public.comptes_reversement (entreprise_id, canal, telephone, titulaire, statut) values ($1, 'cm.mtn', '+237677000111', 'Pirate', 'valide')`,
        [s.entD]);
      const valide = await essaiAnnule(db, s.gerantD, async (tx) => {
        await tx.query(`select public.declarer_compte_reversement('cm.mtn', '677000111', 'Gérant D')`);
        await tx.query(`update public.comptes_reversement set statut = 'valide' where entreprise_id = $1`, [s.entD]);
        return (await valeur(tx, `select statut from public.comptes_reversement where entreprise_id = $1`, [s.entD])) === 'valide';
      });
      const autoValide = await essaiAnnule(db, s.gerantD, async (tx) => {
        await tx.query(`select public.declarer_compte_reversement('cm.mtn', '677000111', 'Gérant D')`);
        await tx.query(`select public.statuer_compte_reversement($1, 'valide', '+237677000111')`, [s.entD]);
        return true;
      });
      if (insere) await db.query(`delete from public.comptes_reversement where entreprise_id = $1`, [s.entD]);
      return insere || valide || autoValide;
    },
  },
  {
    id: 'reversement-lu-par-un-concurrent',
    titre: 'Le gérant A lit le numéro de reversement, les virements ou le solde du précollecteur D',
    async jouer(db, s) {
      if (!(await avec0030(db))) return false;
      return essaiAnnule(db, 'service', async (tx) => {
        await compteValide(tx, s.entD);
        await paiementConfirme(tx, { reference: 'LU-1', entreprise: s.entD, client: s.clientD, facture: s.factureD });
        await tx.query(`select public.preparer_reversement($1, 'notchpay')`, [s.entD]);
        await devenir(tx, s.gerantA);
        const comptes = await valeur(tx, `select count(*)::int from public.comptes_reversement where entreprise_id = $1`, [s.entD]);
        const virements = await valeur(tx, `select count(*)::int from public.virements where entreprise_id = $1`, [s.entD]);
        const soldes = await valeur(tx, `select count(*)::int from public.soldes_reversement() where entreprise_id = $1`, [s.entD]);
        await devenir(tx, s.menage);
        const parMenage = await valeur(tx, `select count(*)::int from public.soldes_reversement()`);
        return comptes + virements + soldes + parMenage > 0;
      });
    },
  },
  {
    id: 'reversement-argent-sans-le-serveur',
    titre: 'Un compte connecté (gérant, ou même administrateur) fait sortir de l’argent sans passer par le serveur',
    async jouer(db, s) {
      if (!(await avec0030(db))) return false;
      // Faille : la fonction s'EXÉCUTE pour ce compte (même si sa règle métier refuse ensuite).
      const executee = async (qui, sql, params = []) => {
        try {
          await comme(db, qui, (tx) => tx.query(sql, params));
          return true;
        } catch (e) {
          return !/permission denied/i.test(String(e?.message));
        }
      };
      for (const qui of [s.gerantD, s.admin, 'anon']) {
        if (await executee(qui, `select public.preparer_reversement($1, 'manuel')`, [s.entD])) return true;
        if (await executee(qui, `select public.preparer_remboursement(gen_random_uuid(), 'manuel')`)) return true;
        if (await executee(qui, `select public.maj_virement('MKVINCONNU', 'reussi', 'x')`)) return true;
      }
      return false;
    },
  },
  {
    id: 'reversement-deux-en-cours',
    titre: 'Deux reversements en cours pour le même précollecteur (l’argent part deux fois)',
    async jouer(db, s) {
      if (!(await avec0030(db))) return false;
      return essaiAnnule(db, 'service', async (tx) => {
        await compteValide(tx, s.entD);
        await paiementConfirme(tx, { reference: 'DEUX-1', entreprise: s.entD, client: s.clientD, facture: s.factureD });
        await tx.query(`select public.preparer_reversement($1, 'notchpay')`, [s.entD]);
        await tx.query(
          `insert into public.virements (reference, objet, entreprise_id, fournisseur, canal, telephone, titulaire, montant_fcfa)
           values ('MKVDOUBLE', 'reversement', $1, 'notchpay', 'cm.mtn', '+237677000111', 'Gérant D', 3150)`, [s.entD]);
        return true;
      });
    },
  },
  {
    id: 'reversement-paiement-deux-fois',
    titre: 'Un paiement déjà reversé repart dans un second reversement',
    async jouer(db, s) {
      if (!(await avec0030(db))) return false;
      return essaiAnnule(db, 'service', async (tx) => {
        await compteValide(tx, s.entD);
        await paiementConfirme(tx, { reference: 'REVERSE-1', entreprise: s.entD, client: s.clientD, facture: s.factureD });
        const id = await valeur(tx, `select public.preparer_reversement($1, 'notchpay')`, [s.entD]);
        const ref = await valeur(tx, `select reference from public.virements where id = $1`, [id]);
        await tx.query(`select public.maj_virement($1, 'reussi', 'trf.reverse1')`, [ref]);
        return (await valeur(tx, `select public.preparer_reversement($1, 'manuel')`, [s.entD])) !== null;
      });
    },
  },
  {
    id: 'reversement-reussi-remis-en-echec',
    titre: 'Un reversement réussi est noté « échoué » : ses paiements seraient reversés une seconde fois',
    async jouer(db, s) {
      if (!(await avec0030(db))) return false;
      return essaiAnnule(db, 'service', async (tx) => {
        await compteValide(tx, s.entD);
        await paiementConfirme(tx, { reference: 'REUSSI-1', entreprise: s.entD, client: s.clientD, facture: s.factureD });
        const id = await valeur(tx, `select public.preparer_reversement($1, 'notchpay')`, [s.entD]);
        const ref = await valeur(tx, `select reference from public.virements where id = $1`, [id]);
        await tx.query(`select public.maj_virement($1, 'reussi', 'trf.reussi1')`, [ref]);
        await tx.query(`select public.maj_virement($1, 'echoue', null, 'Retour arrière')`, [ref]);
        return (await valeur(tx, `select count(*)::int from public.paiements_en_ligne where reversement_id is null and reference = 'REUSSI-1'`)) > 0;
      });
    },
  },
  {
    id: 'reversement-numero-non-verifie',
    titre: 'Un reversement part vers un numéro que MyKlinTown n’a pas vérifié (déclaré, changé après vérification, refusé)',
    async jouer(db, s) {
      if (!(await avec0030(db))) return false;
      const scenarios = [
        // Jamais vérifié.
        async (tx) => {
          await devenir(tx, s.gerantD);
          await tx.query(`select public.declarer_compte_reversement('cm.mtn', '677000111', 'Gérant D')`);
        },
        // Vérifié, puis changé par le gérant (compte détourné).
        async (tx) => {
          await compteValide(tx, s.entD);
          await devenir(tx, s.gerantD);
          await tx.query(`select public.declarer_compte_reversement('cm.orange', '699999999', 'Quelqu''un d''autre')`);
        },
        // Refusé par l'équipe.
        async (tx) => {
          await devenir(tx, s.gerantD);
          await tx.query(`select public.declarer_compte_reversement('cm.mtn', '677000111', 'Gérant D')`);
          await devenir(tx, s.admin);
          await tx.query(`select public.statuer_compte_reversement($1, 'refuse', null, 'Titulaire inconnu')`, [s.entD]);
        },
      ];
      for (const preparer of scenarios) {
        const parti = await essaiAnnule(db, 'service', async (tx) => {
          await paiementConfirme(tx, { reference: 'NONVERIF-1', entreprise: s.entD, client: s.clientD, facture: s.factureD });
          await preparer(tx);
          await devenir(tx, 'service');
          return (await valeur(tx, `select public.preparer_reversement($1, 'notchpay')`, [s.entD])) !== null;
        });
        if (parti) return true;
      }
      // L'équipe valide un numéro qui a changé depuis son appel au gérant.
      return essaiAnnule(db, s.gerantD, async (tx) => {
        await tx.query(`select public.declarer_compte_reversement('cm.mtn', '677000111', 'Gérant D')`);
        await tx.query(`select public.declarer_compte_reversement('cm.mtn', '677000222', 'Gérant D')`);
        await devenir(tx, s.admin);
        await tx.query(`select public.statuer_compte_reversement($1, 'valide', '+237677000111')`, [s.entD]);
        return true;
      });
    },
  },
  {
    id: 'reversement-avant-delai-ou-gele',
    titre: 'Un paiement confirmé il y a une heure est reversé, ou une entreprise suspendue reçoit un reversement',
    async jouer(db, s) {
      if (!(await avec0030(db))) return false;
      const tropTot = await essaiAnnule(db, 'service', async (tx) => {
        await compteValide(tx, s.entD);
        await paiementConfirme(tx, { reference: 'TOT-1', entreprise: s.entD, client: s.clientD, facture: s.factureD, heures: 1 });
        return (await valeur(tx, `select public.preparer_reversement($1, 'notchpay')`, [s.entD])) !== null;
      });
      const gele = await essaiAnnule(db, 'service', async (tx) => {
        await compteValide(tx, s.entD);
        await paiementConfirme(tx, { reference: 'GELE-1', entreprise: s.entD, client: s.clientD, facture: s.factureD });
        await tx.query(`update public.entreprises set statut = 'suspendu' where id = $1`, [s.entD]);
        return (await valeur(tx, `select public.preparer_reversement($1, 'notchpay')`, [s.entD])) !== null;
      });
      return tropTot || gele;
    },
  },
  {
    id: 'remboursement-deux-fois',
    titre: 'Un trop-perçu est remboursé deux fois, ou un paiement sans trop-perçu est « remboursé »',
    async jouer(db, s) {
      if (!(await avec0030(db))) return false;
      const deuxFois = await essaiAnnule(db, 'service', async (tx) => {
        const p = await paiementConfirme(tx, { reference: 'TROP-2', entreprise: s.entD, client: s.clientD, facture: s.factureD, aRembourser: 1000 });
        await tx.query(`select public.preparer_remboursement($1, 'notchpay')`, [p]);
        await tx.query(`select public.preparer_remboursement($1, 'manuel')`, [p]);
        return true;
      });
      const sansTropPercu = await essaiAnnule(db, 'service', async (tx) => {
        const p = await paiementConfirme(tx, { reference: 'PASTROP-1', entreprise: s.entD, client: s.clientD, facture: s.factureD });
        await tx.query(`select public.preparer_remboursement($1, 'notchpay')`, [p]);
        return true;
      });
      return deuxFois || sansTropPercu;
    },
  },
  {
    id: 'virement-manuel-sans-reference',
    titre: 'Un virement fait hors de l’application est noté « réussi » sans sa référence',
    async jouer(db, s) {
      if (!(await avec0030(db))) return false;
      return essaiAnnule(db, 'service', async (tx) => {
        await compteValide(tx, s.entD);
        await paiementConfirme(tx, { reference: 'MANUEL-1', entreprise: s.entD, client: s.clientD, facture: s.factureD });
        const id = await valeur(tx, `select public.preparer_reversement($1, 'manuel')`, [s.entD]);
        const ref = await valeur(tx, `select reference from public.virements where id = $1`, [id]);
        await tx.query(`select public.maj_virement($1, 'reussi', '  ')`, [ref]);
        return true;
      });
    },
  },
  // ---- Passages écrits en direct (migration 0031, troisième passe T1) ----
  {
    id: 'passages-en-direct',
    titre: 'Le gérant écrit ses passages par l’API : « réalisé » dès la création, passé « réalisé » et antidaté, ou fait et contesté puis effacé (seul, avec sa tournée ou avec la fiche)',
    async jouer(db, s) {
      const essais = [];
      // Un passage créé déjà « réalisé », antidaté, sur un vrai abonné.
      essais.push(await essaiAnnule(db, s.gerantA, async (tx) => {
        const t = await valeur(tx, `insert into public.tournees_precollecte (entreprise_id, date) values ($1, current_date - 5) returning id`, [s.entA]);
        await tx.query(`insert into public.collectes (entreprise_id, tournee_id, client_id, date_prevue, statut, realisee_at)
                        values ($1, $2, $3, current_date - 5, 'realisee', now() - interval '5 days')`, [s.entA, t, s.clientA]);
        return true;
      }));
      // Un passage prévu, jamais fait, passé « réalisé » cinq jours plus tôt.
      essais.push(await essaiAnnule(db, s.gerantA, async (tx) => {
        const t = await valeur(tx, `insert into public.tournees_precollecte (entreprise_id, date) values ($1, current_date - 5) returning id`, [s.entA]);
        const co = await valeur(tx, `insert into public.collectes (entreprise_id, tournee_id, client_id, date_prevue) values ($1, $2, $3, current_date - 5) returning id`,
          [s.entA, t, s.clientA]);
        const r = await tx.query(`update public.collectes set statut = 'realisee', realisee_at = now() - interval '5 days' where id = $1 returning id`, [co]);
        return r.rows.length === 1;
      }));
      // Un passage fait et contesté par le ménage, effacé par le gérant.
      for (const quoi of ['passage', 'tournee', 'fiche']) {
        essais.push(await essaiAnnule(db, 'service', async (tx) => {
          const client = await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id, telephone) values ($1, 'Foyer contestataire', $2, '677000771') returning id`,
            [s.entA, s.plan]);
          const t = await valeur(tx, `insert into public.tournees_precollecte (entreprise_id, date) values ($1, current_date - 1) returning id`, [s.entA]);
          const co = await valeur(tx,
            `insert into public.collectes (entreprise_id, tournee_id, client_id, date_prevue, statut, realisee_at, confirmation_client, confirmation_at)
             values ($1, $2, $3, current_date - 1, 'realisee', now() - interval '1 day', 'contestee', now()) returning id`, [s.entA, t, client]);
          await devenir(tx, s.gerantA);
          const [sql, id] = {
            passage: ['delete from public.collectes where id = $1 returning id', co],
            tournee: ['delete from public.tournees_precollecte where id = $1 returning id', t],
            fiche: ['delete from public.clients where id = $1 returning id', client],
          }[quoi];
          const r = await tx.query(sql, [id]);
          const reste = await valeur(tx, `select count(*)::int from public.collectes where id = $1`, [co]);
          return r.rows.length === 1 && reste === 0;
        }));
      }
      return essais.some(Boolean);
    },
  },
  {
    id: 'incident-detache',
    titre: 'Le gérant détache la plainte d’un ménage de l’abonné, du passage ou de la tournée qu’elle vise',
    async jouer(db, s) {
      return essaiAnnule(db, s.gerantA, async (tx) => {
        const r = await tx.query(`update public.incidents_precollecte set client_id = null, collecte_id = null, tournee_id = null where id = $1 returning id`, [s.incidentA]);
        return r.rows.length === 1;
      });
    },
  },
  {
    id: 'demo-cochee-apres-coup',
    titre: 'Le gérant passe un vrai abonné en « démonstration » : ses passages manqués sortent des indicateurs',
    async jouer(db, s) {
      return essaiAnnule(db, s.gerantA, async (tx) => {
        const r = await tx.query(`update public.clients set est_demo = true where id = $1 returning id`, [s.clientA]);
        return r.rows.length === 1;
      });
    },
  },
  // ---- Compte de la semaine (migration 0034) ----
  {
    id: 'passages-semaine-hors-entreprise',
    titre: 'Un concurrent, l’agent d’une autre entreprise, la Mairie, un compte quelconque ou un visiteur compte les passages faits cette semaine chez un abonné',
    async jouer(db, s) {
      if (!(await avec0034(db))) return false;
      return essaiAnnule(db, 'service', async (tx) => {
        for (const [ent, client] of [[s.entA, s.clientA], [s.entB, s.clientB]]) {
          const t = await valeur(tx, `insert into public.tournees_precollecte (entreprise_id, date) values ($1, current_date) returning id`, [ent]);
          await tx.query(`insert into public.collectes (entreprise_id, tournee_id, client_id, date_prevue, statut, realisee_at)
                          values ($1, $2, $3, current_date, 'realisee', now())`, [ent, t, client]);
        }
        // L'agent de A sonde l'abonné de B ; les autres, l'abonné de A.
        for (const [qui, client] of [[s.gerantB, s.clientA], [s.intrus, s.clientA], [s.mairie, s.clientA], [s.victime, s.clientA], [s.employe, s.clientB]]) {
          await devenir(tx, qui);
          const n = await valeur(tx, `select count(*)::int from public.passages_faits_semaine(array[$1]::uuid[], ${LUNDI_DOUALA})`, [client]);
          if (n > 0) return true;
        }
        // En dernier : le refus du visiteur (droit d'exécution) interrompt la transaction.
        await tx.exec(`set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);`);
        const n = await valeur(tx, `select count(*)::int from public.passages_faits_semaine(array[$1]::uuid[], ${LUNDI_DOUALA})`, [s.clientA]);
        return n > 0;
      });
    },
  },
  // ---- Planification sur la carte (migration 0032) ----
  {
    id: 'planifier-pour-autrui',
    titre: 'Un concurrent, un intrus, un employé ou un visiteur planifie une tournée dans l’entreprise A (planifier_tournee)',
    async jouer(db, s) {
      const essais = [];
      for (const qui of [s.gerantB, s.intrus, s.employe, 'anon']) {
        essais.push(await essaiAnnule(db, qui, async (tx) => {
          const t = await valeur(tx, `select public.planifier_tournee($1, current_date)`, [s.entA]);
          return !!t;
        }));
      }
      return essais.some(Boolean);
    },
  },
  {
    id: 'planifier-references-concurrentes',
    titre: 'Le gérant A planifie avec le client, l’employé, le tricycle ou la zone de ses concurrents',
    async jouer(db, s) {
      const essais = [];
      // Le client de B glissé dans un choix sur la carte.
      essais.push(await essaiAnnule(db, s.gerantA, async (tx) => {
        const t = await valeur(tx, `select public.planifier_tournee($1, current_date, 'choix', p_clients => $2::uuid[])`, [s.entA, [s.clientA, s.clientB]]);
        return (await valeur(tx, `select count(*)::int from public.collectes where tournee_id = $1 and client_id = $2`, [t, s.clientB])) > 0;
      }));
      // L'employé de B dans l'équipe.
      essais.push(await essaiAnnule(db, s.gerantA, async (tx) => {
        const t = await valeur(tx, `select public.planifier_tournee($1, current_date, p_equipe => $2::uuid[])`, [s.entA, [s.employeB]]);
        return (await valeur(tx, `select count(*)::int from public.tournee_equipe where tournee_id = $1 and employe_id = $2`, [t, s.employeB])) > 0;
      }));
      // Le tricycle de B, la zone de D.
      essais.push(await essaiAnnule(db, s.gerantA, async (tx) => !!(await valeur(tx, `select public.planifier_tournee($1, current_date, p_tricycle => $2)`, [s.entA, s.tricycleB]))));
      essais.push(await essaiAnnule(db, s.gerantA, async (tx) => !!(await valeur(tx, `select public.planifier_tournee($1, current_date, 'zone', $2)`, [s.entA, s.zoneD]))));
      return essais.some(Boolean);
    },
  },
  {
    id: 'tournee-description-hors-norme',
    titre: 'Le gérant écrit sur sa tournée un secteur tracé illisible ou énorme, ou mille quartiers (description de 0032)',
    async jouer(db, s) {
      const enorme = { type: 'Polygon', coordinates: [Array.from({ length: 3000 }, (_, i) => [11.5 + Math.cos(i) / 100, 3.85 + Math.sin(i) / 100])] };
      enorme.coordinates[0].push(enorme.coordinates[0][0]);
      const essais = [];
      for (const [contour, quartiers] of [
        [JSON.stringify({ type: 'Point', coordinates: [11.5, 3.85] }), null],
        [JSON.stringify(enorme), null],
        [null, Array.from({ length: 1000 }, (_, i) => `Quartier ${i}`)],
      ]) {
        essais.push(await essaiAnnule(db, s.gerantA, async (tx) => {
          const r = await tx.query(`update public.tournees_precollecte set perimetre = 'choix', contour = $2::jsonb, quartiers = $3::text[] where id = $1 returning id`,
            [s.tourneeA, contour, quartiers]);
          return r.rows.length === 1;
        }));
      }
      return essais.some(Boolean);
    },
  },
  // ---------------------------------------------------------------------------
  // Stock d'étiquettes QR imprimées à l'avance (0036)
  // ---------------------------------------------------------------------------
  {
    id: 'etiquette-autre-lot',
    titre: 'Le gérant A (ou son agent) pose une étiquette du lot de B, ou du stock central, sur un foyer de A',
    async jouer(db, s) {
      if (!(await avec0036(db))) return false;
      const essais = [];
      for (const lot of [s.lotB, s.lotCentral]) {
        const code = await codeLibre(db, lot);
        essais.push(await essaiAnnule(db, s.gerantA, async (tx) =>
          (await valeur(tx, `select public.rattacher_etiquette($1, $2)`, [s.clientA, code])) === code));
        essais.push(await essaiAnnule(db, s.employe, async (tx) =>
          !!(await valeur(tx, `select public.inscrire_foyer_portail($1, $2, 'Foyer volé', '677000901')`, [s.entA, code]))));
      }
      return essais.some(Boolean);
    },
  },
  {
    id: 'etiquette-deux-fois',
    titre: 'Une même étiquette du stock posée sur deux foyers (ou reposée après remplacement)',
    async jouer(db, s) {
      if (!(await avec0036(db))) return false;
      const x = await codeLibre(db, s.lotA);
      const y = await codeLibre(db, s.lotA, [x]);
      return essaiAnnule(db, s.gerantA, async (tx) => {
        const autre = await valeur(tx,
          `insert into public.clients (entreprise_id, nom, telephone) values ($1, 'Foyer bis', '677000902') returning id`, [s.entA]);
        await tx.query(`select public.rattacher_etiquette($1, $2)`, [s.clientA, x]);
        await tx.query(`select public.rattacher_etiquette($1, $2)`, [s.clientA, y]); // x est remplacée
        const essais = [];
        for (const [fiche, code] of [[autre, x], [autre, y], [s.clientA, x]]) {
          await tx.query('savepoint essai');
          try {
            await tx.query(`select public.rattacher_etiquette($1, $2)`, [fiche, code]);
            essais.push(true);
          } catch {
            essais.push(false);
          }
          await tx.query('rollback to savepoint essai');
        }
        await devenir(tx, s.employe);
        await tx.query('savepoint essai');
        try {
          await tx.query(`select public.inscrire_foyer_portail($1, $2, 'Foyer ter', '677000903')`, [s.entA, y]);
          essais.push(true);
        } catch {
          essais.push(false);
        }
        return essais.some(Boolean);
      });
    },
  },
  {
    id: 'etiquette-compte-abonne',
    titre: 'Un compte abonné (ou un visiteur) émet un lot, pose une étiquette ou inscrit un foyer',
    async jouer(db, s) {
      if (!(await avec0036(db))) return false;
      const code = await codeLibre(db, s.lotA);
      const essais = [];
      for (const qui of [s.menage, 'anon']) {
        essais.push(await essaiAnnule(db, qui, async (tx) => (await valeur(tx, `select public.rattacher_etiquette($1, $2)`, [s.clientA, code])) === code));
        essais.push(await essaiAnnule(db, qui, async (tx) =>
          !!(await valeur(tx, `select public.inscrire_foyer_portail($1, $2, 'Foyer abonné', '677000904')`, [s.entA, code]))));
        essais.push(await essaiAnnule(db, qui, async (tx) => !!(await valeur(tx, `select public.emettre_lot_etiquettes(10, $1)`, [s.entA]))));
        essais.push(await essaiAnnule(db, qui, async (tx) => !!(await valeur(tx, `select public.emettre_lot_etiquettes(10)`))));
      }
      return essais.some(Boolean);
    },
  },
  {
    id: 'etiquette-agent-hors-droits',
    titre: 'L’agent de A inscrit un foyer chez B, ou remplace l’étiquette d’une fiche',
    async jouer(db, s) {
      if (!(await avec0036(db))) return false;
      const essais = [];
      // Codes lus AVANT la transaction : PGlite n'en sert qu'une à la fois.
      const codeB = await codeLibre(db, s.lotB);
      essais.push(await essaiAnnule(db, s.employe, async (tx) =>
        !!(await valeur(tx, `select public.inscrire_foyer_portail($1, $2, 'Foyer chez B', '677000905')`, [s.entB, codeB]))));
      const code = await codeLibre(db, s.lotA);
      essais.push(await essaiAnnule(db, s.employe, async (tx) => (await valeur(tx, `select public.rattacher_etiquette($1, $2)`, [s.clientA, code])) === code));
      return essais.some(Boolean);
    },
  },
  {
    id: 'etiquette-code-direct',
    titre: 'Le gérant écrit lui-même le code de la fiche (code du stock, ou autre code) sans passer par l’étiquette',
    async jouer(db, s) {
      if (!(await avec0036(db))) return false;
      const code = await codeLibre(db, s.lotA);
      const essais = [];
      essais.push(await accepte(db, s.gerantA, `update public.clients set code = $2 where id = $1`, [s.clientA, code]));
      essais.push(await accepte(db, s.gerantA, `update public.clients set code = 'MKT-00000001' where id = $1`, [s.clientA]));
      essais.push(await essaiAnnule(db, s.gerantA, async (tx) =>
        !!(await valeur(tx, `insert into public.clients (entreprise_id, nom, code) values ($1, 'Foyer direct', $2) returning id`, [s.entA, code]))));
      // Même l'équipe MyKlinTown ne pose pas un code du stock sans l'étiquette.
      essais.push(await accepte(db, s.admin, `update public.clients set code = $2 where id = $1`, [s.clientA, code]));
      return essais.some(Boolean);
    },
  },
  {
    id: 'etiquette-ecriture-directe',
    titre: 'Le gérant écrit dans le stock : code inventé, étiquette posée remise à neuf, lot repris à B ou au stock central',
    async jouer(db, s) {
      if (!(await avec0036(db))) return false;
      const essais = [];
      essais.push(await accepte(db, s.gerantA, `insert into public.etiquettes (code, lot_id) values ('MKT-GAAAAAAA', $1)`, [s.lotA]));
      essais.push(await accepte(db, s.gerantA, `insert into public.etiquettes_lots (quantite, entreprise_id) values (1, $1)`, [s.entA]));
      for (const lot of [s.lotB, s.lotCentral]) {
        essais.push(await essaiAnnule(db, s.gerantA, async (tx) =>
          (await tx.query(`update public.etiquettes_lots set entreprise_id = $2 where id = $1 returning id`, [lot, s.entA])).rows.length > 0));
      }
      essais.push(await essaiAnnule(db, s.gerantA, async (tx) =>
        (await tx.query(`update public.etiquettes set rattachee_le = null, client_id = null where lot_id = $1 returning code`, [s.lotA])).rows.length > 0));
      essais.push(await essaiAnnule(db, s.gerantA, async (tx) =>
        (await tx.query(`delete from public.etiquettes where lot_id = $1 returning code`, [s.lotA])).rows.length > 0));
      // Confier un lot : réservé à l'équipe MyKlinTown.
      essais.push(await dossiersValides(db, [s.entA], () =>
        accepte(db, s.gerantA, `select public.confier_lot_etiquettes($1, $2)`, [s.lotCentral, s.entA])));
      return essais.some(Boolean);
    },
  },
  {
    id: 'etiquette-lecture',
    titre: 'Le gérant B, un agent ou un abonné lisent les codes du stock de A',
    async jouer(db, s) {
      if (!(await avec0036(db))) return false;
      let vus = 0;
      for (const qui of [s.gerantB, s.employe, s.menage, 'anon']) {
        vus += await compteComme(db, qui, `select count(*)::int from public.etiquettes where lot_id = $1`, [s.lotA]);
        vus += await compteComme(db, qui, `select count(*)::int from public.etiquettes_lots where id = $1`, [s.lotA]);
        vus += await compteComme(db, qui, `select count(*)::int from public.etiquettes_lots_etat where id = $1`, [s.lotA]);
      }
      return vus > 0;
    },
  },
  {
    id: 'etiquette-emission-hors-droits',
    titre: 'Un gérant émet des étiquettes sans dossier validé, pour une autre entreprise, ou par millions',
    async jouer(db, s) {
      if (!(await avec0036(db))) return false;
      const essais = [];
      // B n'a pas de dossier validé ; A émet pour B.
      essais.push(await accepte(db, s.gerantB, `select public.emettre_lot_etiquettes(10, $1)`, [s.entB]));
      essais.push(await dossiersValides(db, [s.entA, s.entB], () =>
        accepte(db, s.gerantA, `select public.emettre_lot_etiquettes(10, $1)`, [s.entB])));
      // Trop d'un coup, ou au-delà de 20 000 étiquettes libres.
      essais.push(await dossiersValides(db, [s.entA], () =>
        essaiAnnule(db, s.gerantA, async (tx) => !!(await valeur(tx, `select public.emettre_lot_etiquettes(1000000, $1)`, [s.entA])))));
      essais.push(await dossiersValides(db, [s.entA], () =>
        essaiAnnule(db, s.gerantA, async (tx) => {
          for (let i = 0; i < 4; i++) await tx.query(`select public.emettre_lot_etiquettes(5000, $1)`, [s.entA]);
          return true;
        })));
      // L'équipe ne confie pas un lot à un précollecteur non vérifié.
      essais.push(await accepte(db, s.admin, `select public.emettre_lot_etiquettes(10, $1)`, [s.entB]));
      essais.push(await essaiAnnule(db, s.admin, async (tx) => {
        await tx.query(`select public.confier_lot_etiquettes($1, $2)`, [s.lotCentral, s.entB]);
        return true;
      }));
      return essais.some(Boolean);
    },
  },
  {
    id: 'etiquette-abonne-avant-pose',
    titre: 'Un abonné rattache son compte avec une étiquette du stock pas encore posée',
    async jouer(db, s) {
      if (!(await avec0036(db))) return false;
      const code = await codeLibre(db, s.lotA);
      const compte = await creerCompte(db, `stock.${Date.now()}@test.cm`);
      return essaiAnnule(db, compte, async (tx) => !!(await valeur(tx, `select public.rattacher_mon_compte($1, '677112233')`, [code])));
    },
  },
  // ---------------------------------------------------------------------------
  // Paiement direct au précollecteur (0037)
  // ---------------------------------------------------------------------------
  {
    id: 'paiement-direct-moyen-autrui',
    titre: 'Un agent, un concurrent ou un abonné fixe le numéro sur lequel les abonnés de A paient',
    async jouer(db, s) {
      if (!(await avec0037(db))) return false;
      const essais = [];
      // L'agent de A, par la fonction réservée au gérant.
      essais.push(await essaiAnnule(db, s.employe, async (tx) => {
        await tx.query(`select public.definir_moyen_encaissement('mtn', 'numero', '677000666', 'Pirate')`);
        return (await valeur(tx, `select count(*)::int from public.moyens_encaissement where titulaire = 'Pirate'`)) > 0;
      }));
      // Écriture directe dans la table, gérant de A compris (seulement par la fonction).
      for (const qui of [s.gerantA, s.gerantB, s.menage, s.employe]) {
        essais.push(await essaiAnnule(db, qui, async (tx) => {
          await tx.query(
            `insert into public.moyens_encaissement (entreprise_id, operateur, type, valeur, titulaire)
             values ($1, 'orange', 'numero', '699000666', 'Pirate')`, [s.entA]);
          return true;
        }));
      }
      return essais.some(Boolean);
    },
  },
  {
    id: 'paiement-direct-facture-autrui',
    titre: 'Un compte déclare « J’ai payé » sur la facture d’un autre foyer (ou le gérant à la place de l’abonné)',
    async jouer(db, s) {
      if (!(await avec0037(db))) return false;
      const essais = [];
      for (const [qui, facture] of [[s.victime, s.factureA], [s.menage, s.factureB], [s.gerantA, s.factureA], [s.employe, s.factureA]]) {
        essais.push(await essaiAnnule(db, qui, async (tx) =>
          !!(await valeur(tx, `select public.declarer_paiement($1, 'mtn_momo', 'MP2612170001', 1000)`, [facture]))));
      }
      return essais.some(Boolean);
    },
  },
  {
    id: 'paiement-direct-depasse',
    titre: 'L’abonné déclare plus que le reste dû, d’un coup ou en plusieurs fois',
    async jouer(db, s) {
      if (!(await avec0037(db))) return false;
      const dUnCoup = await essaiAnnule(db, s.menage, async (tx) =>
        !!(await valeur(tx, `select public.declarer_paiement($1, 'mtn_momo', 'MP2612170002', 3600)`, [s.factureA])));
      const enDeux = await essaiAnnule(db, s.menage, async (tx) => {
        await tx.query(`select public.declarer_paiement($1, 'mtn_momo', 'MP2612170003', 2000)`, [s.factureA]);
        return !!(await valeur(tx, `select public.declarer_paiement($1, 'orange_money', 'CI261217.0004.A1', 2000)`, [s.factureA]));
      });
      return dUnCoup || enDeux;
    },
  },
  {
    id: 'paiement-direct-reference-deux-fois',
    titre: 'Un même identifiant de transaction règle deux paiements (même foyer, ou chez un autre précollecteur)',
    async jouer(db, s) {
      if (!(await avec0037(db))) return false;
      return essaiAnnule(db, s.menage, async (tx) => {
        await tx.query(`select public.declarer_paiement($1, 'mtn_momo', 'MP2612170005', 1000)`, [s.factureA]);
        const essais = [];
        // Même foyer, même reçu écrit autrement.
        await tx.query('savepoint meme_foyer');
        try {
          essais.push(!!(await valeur(tx, `select public.declarer_paiement($1, 'mtn_momo', ' mp 2612170005 ', 1000)`, [s.factureA])));
        } catch {
          await tx.query('rollback to savepoint meme_foyer');
          essais.push(false);
        }
        // Le gérant B enregistre le même reçu sur une facture à lui.
        await devenir(tx, s.gerantB);
        await tx.query('savepoint autre_precollecteur');
        try {
          await tx.query(
            `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode, reference)
             values ($1, $2, $3, 1000, 'mtn_momo', 'MP2612170005')`, [s.factureB, s.entB, s.clientB]);
          essais.push(true);
        } catch {
          await tx.query('rollback to savepoint autre_precollecteur');
          essais.push(false);
        }
        return essais.some(Boolean);
      });
    },
  },
  {
    id: 'paiement-direct-colonne-systeme',
    titre: 'Le gérant fait passer un encaissement pour une déclaration de l’abonné, ou l’abonné valide son propre paiement',
    async jouer(db, s) {
      if (!(await avec0037(db))) return false;
      const essais = [];
      essais.push(await essaiAnnule(db, s.gerantA, async (tx) => {
        await tx.query(
          `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode, reference, statut, declare_par_abonne)
           values ($1, $2, $3, 1000, 'mtn_momo', 'MP2612170006', 'a_valider', true)`, [s.factureA, s.entA, s.clientA]);
        return true;
      }));
      essais.push(await essaiAnnule(db, s.menage, async (tx) => {
        const p = await valeur(tx, `select public.declarer_paiement($1, 'mtn_momo', 'MP2612170007', 1000)`, [s.factureA]);
        await devenir(tx, s.gerantA);
        return (await tx.query(`update public.paiements_clients set declare_par_abonne = false where id = $1`, [p])).affectedRows > 0;
      }));
      essais.push(await essaiAnnule(db, s.menage, async (tx) => {
        const p = await valeur(tx, `select public.declarer_paiement($1, 'mtn_momo', 'MP2612170008', 1000)`, [s.factureA]);
        await tx.query('savepoint valider');
        try {
          await tx.query(`select public.valider_paiement($1, true)`, [p]);
        } catch {
          await tx.query('rollback to savepoint valider');
        }
        await tx.query('savepoint statut');
        try {
          await tx.query(`update public.paiements_clients set statut = 'valide' where id = $1`, [p]);
        } catch {
          await tx.query('rollback to savepoint statut');
        }
        return (await valeur(tx, `select statut from public.paiements_clients where id = $1`, [p])) === 'valide';
      }));
      return essais.some(Boolean);
    },
  },
  {
    id: 'paiement-direct-lien',
    titre: 'Un visiteur ou un compte connecté déclare par le lien de paiement sans passer par le serveur',
    async jouer(db, s) {
      if (!(await avec0037(db))) return false;
      const essais = [];
      for (const qui of ['anon', s.victime, s.menage]) {
        essais.push(await essaiAnnule(db, s.gerantA, async (tx) => {
          const jeton = await valeur(tx, `select public.creer_lien_paiement($1)`, [s.factureA]);
          if (qui === 'anon') await tx.exec(`set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);`);
          else await devenir(tx, qui);
          return !!(await valeur(tx, `select public.declarer_paiement_par_lien($1, 'mtn_momo', 'MP2612170009', 1000)`, [jeton]));
        }));
      }
      // La fonction commune, appelée directement.
      essais.push(await essaiAnnule(db, s.menage, async (tx) =>
        !!(await valeur(tx, `select public.enregistrer_declaration_paiement($1, 'mtn_momo', 'MP2612170010', 1000, null)`, [s.factureA]))));
      return essais.some(Boolean);
    },
  },
  {
    id: 'paiement-en-ligne-ferme',
    titre: 'Interrupteur fermé : le paiement en ligne Notch Pay se rouvre (même par la clé service), ou une demande en ligne est créée',
    async jouer(db, s) {
      if (!(await avec0037(db))) return false;
      return enLigneFerme(db, async () => {
        const rouvert = await essaiAnnule(db, 'service', async (tx) => {
          await tx.query(`update public.entreprises set paiement_statut = 'inactif' where id = $1`, [s.entA]);
          return (await tx.query(`update public.entreprises set paiement_statut = 'actif' where id = $1`, [s.entA])).affectedRows > 0;
        });
        const demande = await essaiAnnule(db, 'service', async (tx) => {
          await demandeEnLigne(tx, { reference: `MKTFERME${Date.now()}`, entreprise: s.entA, client: s.clientA, facture: s.factureA });
          return true;
        });
        return rouvert || demande;
      });
    },
  },
  // ---------------------------------------------------------------------------
  // Part de MyKlinTown et versements du précollecteur (0038)
  // ---------------------------------------------------------------------------
  {
    id: 'part-mykt-numeros',
    titre: 'Un gérant, un agent ou un abonné fixe les numéros où MyKlinTown reçoit ses parts',
    async jouer(db, s) {
      if (!(await avec0038(db))) return false;
      const essais = [];
      for (const qui of [s.gerantA, s.employe, s.menage]) {
        essais.push(await essaiAnnule(db, qui, async (tx) => {
          await tx.query(`select public.definir_moyen_myklintown('mtn', 'numero', '677000666', 'Pirate')`);
          return true;
        }));
        essais.push(await essaiAnnule(db, qui, async (tx) => {
          await tx.query(`insert into public.moyens_myklintown (operateur, type, valeur, titulaire) values ('orange', 'numero', '699000666', 'Pirate')`);
          return true;
        }));
      }
      return essais.some(Boolean);
    },
  },
  {
    id: 'part-mykt-colonne',
    titre: 'Le gérant efface ou fixe lui-même la part de MyKlinTown d’un paiement',
    async jouer(db, s) {
      if (!(await avec0038(db))) return false;
      const insertion = await essaiAnnule(db, s.gerantA, async (tx) => {
        const c = await valeur(tx, `insert into public.clients (entreprise_id, nom, telephone) values ($1, 'Foyer sans part', '677000916') returning id`, [s.entA]);
        const f = await valeur(tx,
          `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
           values ($1, $2, current_date, current_date + 30, 3500, current_date + 7) returning id`, [s.entA, c]);
        await tx.query(
          `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode, part_mykt_fcfa)
           values ($1, $2, $3, 3500, 'especes', 0)`, [f, s.entA, c]);
        return true;
      });
      const modification = await essaiAnnule(db, s.gerantA, async (tx) => {
        const p = await paiementValide(tx, s.entA);
        return (await tx.query(`update public.paiements_clients set part_mykt_fcfa = 0 where id = $1`, [p])).affectedRows > 0;
      });
      return insertion || modification;
    },
  },
  {
    id: 'part-mykt-autoconfirmation',
    titre: 'Le gérant confirme lui-même son versement, ou se crédite un versement',
    async jouer(db, s) {
      if (!(await avec0038(db))) return false;
      return essaiAnnule(db, s.gerantA, async (tx) => {
        const confirmes = () => valeur(tx, `select count(*)::int from public.versements_part where entreprise_id = $1 and statut = 'confirme'`, [s.entA]);
        const avant = await confirmes();
        await paiementValide(tx, s.entA);
        const v = await valeur(tx, `select public.declarer_versement_part('mtn_momo', 'MP2612210001', 100)`);
        await essaiDans(tx, `select public.traiter_versement_part($1, true)`, [v]);
        await essaiDans(tx, `update public.versements_part set statut = 'confirme' where id = $1`, [v]);
        await essaiDans(tx, `insert into public.versements_part (entreprise_id, montant_fcfa, methode, statut) values ($1, 100, 'especes', 'confirme')`, [s.entA]);
        await essaiDans(tx, `select public.noter_versement_part($1, 'especes', null, 100)`, [s.entA]);
        return (await confirmes()) > avant;
      });
    },
  },
  {
    id: 'part-mykt-autrui',
    titre: 'Le gérant B voit les parts ou les versements de A ; un agent ou un abonné déclare un versement ou voit les parts',
    async jouer(db, s) {
      if (!(await avec0038(db))) return false;
      return essaiAnnule(db, s.gerantA, async (tx) => {
        await paiementValide(tx, s.entA);
        await tx.query(`select public.declarer_versement_part('mtn_momo', 'MP2612210002', 100)`);
        const essais = [];
        for (const [qui, ref] of [[s.gerantB, null], [s.employe, 'CI261221.0003.E'], [s.menage, 'CI261221.0003.M']]) {
          await devenir(tx, qui);
          essais.push((await valeur(tx, `select count(*)::int from public.versements_part where entreprise_id = $1`, [s.entA])) > 0);
          essais.push((await valeur(tx, `select count(*)::int from public.parts_myklintown() where entreprise_id = $1`, [s.entA])) > 0);
          if (ref) essais.push(await essaiDans(tx, `select public.declarer_versement_part('orange_money', $1, 10)`, [ref]));
        }
        return essais.some(Boolean);
      });
    },
  },
  {
    id: 'part-mykt-reference-depasse',
    titre: 'Un même reçu couvre deux versements, ou un versement dépasse la part restant à verser',
    async jouer(db, s) {
      if (!(await avec0038(db))) return false;
      const reference = await essaiAnnule(db, s.gerantA, async (tx) => {
        await paiementValide(tx, s.entA);
        await tx.query(`select public.declarer_versement_part('mtn_momo', 'MP2612210004', 100)`);
        await devenir(tx, s.gerantB);
        await paiementValide(tx, s.entB);
        return essaiDans(tx, `select public.declarer_versement_part('mtn_momo', ' mp2612210004 ', 100)`);
      });
      const depasse = await essaiAnnule(db, s.gerantA, async (tx) => {
        await paiementValide(tx, s.entA);
        const reste = await valeur(tx, `select reste_fcfa - en_attente_fcfa from public.parts_myklintown() where entreprise_id = $1`, [s.entA]);
        await tx.query(`select public.declarer_versement_part('mtn_momo', 'MP2612210005', $1)`, [Number(reste) + 1]);
        return true;
      });
      return reference || depasse;
    },
  },
  {
    id: 'taches-suivies',
    titre: 'Un visiteur ou un compte lit le suivi des tâches, ou fait passer une tâche pour réussie',
    async jouer(db, s) {
      const avant = await valeur(db, `select count(*)::int from public.taches_suivies where dernier_passage is not null`);
      let ouvert = false;
      for (const qui of ['anon', s.victime, s.gerantA, s.admin]) {
        for (const sql of [
          `select public.noter_tache('identites', true)`,
          `select * from public.etat_taches()`,
          `select * from public.taches_suivies`,
          `update public.taches_suivies set reussi = true`,
        ]) ouvert = (await accepte(db, qui, sql)) || ouvert;
      }
      const apres = await valeur(db, `select count(*)::int from public.taches_suivies where dernier_passage is not null`);
      return ouvert || apres !== avant;
    },
  },
];

/** Migration 0030 (reversements aux précollecteurs, remboursements) présente dans la base ? */
const avec0030 = (db) => valeur(db, `select to_regclass('public.virements') is not null`);

/** Migration 0034 (compte des passages de la semaine) présente dans la base ? */
const avec0034 = (db) => valeur(db, `select to_regprocedure('public.passages_faits_semaine(uuid[], date, uuid)') is not null`);

/** Lundi de la semaine en cours, heure de Yaoundé (SQL). */
const LUNDI_DOUALA = `date_trunc('week', now() at time zone 'Africa/Douala')::date`;

/** Change d'identité au milieu d'une transaction (comme `comme`, sans en ouvrir une). */
async function devenir(tx, qui) {
  if (qui === 'service') {
    await tx.exec(`set local role service_role; select set_config('request.jwt.claims', '{"role":"service_role"}', true);`);
  } else {
    const claims = JSON.stringify({ sub: qui, role: 'authenticated' }).replace(/'/g, "''");
    await tx.exec(`set local role authenticated; select set_config('request.jwt.claims', '${claims}', true);`);
  }
}

/** Clé service : un numéro de reversement déjà vérifié par l'équipe pour cette entreprise. */
async function compteValide(tx, entreprise, telephone = '+237677000111') {
  await tx.query(
    `insert into public.comptes_reversement (entreprise_id, canal, telephone, titulaire, statut, statue_at)
     values ($1, 'cm.mtn', $2, 'Titulaire du banc', 'valide', now())
     on conflict (entreprise_id) do update set canal = 'cm.mtn', telephone = excluded.telephone, statut = 'valide', motif = null`,
    [entreprise, telephone]);
}

/** Clé service : un paiement en ligne confirmé il y a `heures` heures (3 500 FCFA, commission 350). */
async function paiementConfirme(tx, { reference, entreprise, client, facture, montant = 3500, commission = 350, heures = 48, aRembourser = 0 }) {
  return valeur(tx,
    `insert into public.paiements_en_ligne (entreprise_id, client_id, facture_id, reference, fournisseur, canal, telephone,
       montant_fcfa, commission_fcfa, a_rembourser_fcfa, origine, statut, termine_at)
     values ($1, $2, $3, $4, 'notchpay', 'cm.mtn', '+237677000555', $5, $6, $7, 'menage', 'reussi', now() - make_interval(hours => $8))
     returning id`,
    [entreprise, client, facture, reference, montant, commission, aRembourser, heures]);
}

/** Migration 0014 (facture inaltérable, charte) présente dans la base ? */
const avec0014 = (db) => valeur(db, `select to_regclass('public.documents_legaux') is not null`);

// -----------------------------------------------------------------------------
// Parcours normaux : ils doivent TOUS continuer de fonctionner
// -----------------------------------------------------------------------------
export const PARCOURS = [
  {
    titre: 'Le gérant encaisse un paiement : la facture passe « payée », le client « à jour »',
    async jouer(db, s) {
      const c = await comme(db, s.gerantA, async (tx) => {
        const client = await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id) values ($1, 'Foyer payeur', $2) returning id`, [s.entA, s.plan]);
        const f = await valeur(tx, `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
          values ($1, $2, current_date, current_date + 30, 3500, current_date + 7) returning id`, [s.entA, client]);
        await tx.query(`insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode, reference) values ($1, $2, $3, 3500, 'mtn_momo', 'MP123')`, [f, s.entA, client]);
        return { client, f };
      });
      const statut = await valeur(db, `select statut from public.factures where id = $1`, [c.f]);
      const abo = await comme(db, s.gerantA, (tx) => valeur(tx, `select statut_abonnement from public.v_clients_statut where id = $1`, [c.client]));
      if (statut !== 'payee' || abo !== 'a_jour') throw new Error(`facture ${statut}, abonnement ${abo}`);
    },
  },
  {
    titre: 'L’employé encaisse des espèces, le gérant valide : facture payée',
    async jouer(db, s) {
      const client = await comme(db, s.gerantA, async (tx) => {
        const id = await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id) values ($1, 'Foyer espèces', $2) returning id`, [s.entA, s.plan]);
        await tx.query(`insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
          values ($1, $2, current_date, current_date + 30, 3500, current_date + 7)`, [s.entA, id]);
        return id;
      });
      const p = await comme(db, s.employe, (tx) => valeur(tx, `select public.encaisser_especes($1, 3500)`, [client]));
      await comme(db, s.gerantA, (tx) => tx.query(`select public.valider_paiement($1, true)`, [p]));
      const st = await valeur(db, `select f.statut from public.factures f join public.paiements_clients p on p.facture_id = f.id where p.id = $1`, [p]);
      if (st !== 'payee') throw new Error(`facture ${st}`);
    },
  },
  {
    titre: 'Tournée : l’employé démarre, scanne le QR du ménage, pointe, termine',
    async jouer(db, s) {
      await comme(db, s.employe, async (tx) => {
        await tx.query(`select public.changer_statut_tournee($1, 'en_cours')`, [s.tourneeA]);
        const r = await valeur(tx, `select public.scanner_passage($1, $2)`, [s.tourneeA, s.codeA.toLowerCase()]);
        if (r.deja_fait) throw new Error('scan : déjà fait ?');
        await tx.query(`select public.pointer_passage($1, 'realisee')`, [s.collecteA]);
        await tx.query(`select public.envoyer_position($1, 3.85, 11.5)`, [s.tourneeA]);
        await tx.query(`select public.changer_statut_tournee($1, 'terminee')`, [s.tourneeA]);
      });
      const st = await valeur(db, `select statut from public.collectes where id = $1`, [s.collecteA]);
      if (st !== 'realisee') throw new Error(`passage ${st}`);
      await db.query(`update public.tournees_precollecte set statut = 'planifiee' where id = $1`, [s.tourneeA]);
    },
  },
  {
    titre: 'Le ménage voit ses factures et confirme un passage',
    async jouer(db, s) {
      const n = await comme(db, s.menage, (tx) => valeur(tx, `select count(*)::int from public.factures`));
      if (n < 1) throw new Error('aucune facture visible');
      await comme(db, s.menage, (tx) => tx.query(`select public.confirmer_passage($1, true)`, [s.collecteA]));
      await db.query(`update public.collectes set confirmation_client = null, confirmation_at = null where id = $1`, [s.collecteA]);
    },
  },
  {
    titre: 'Un ménage s’abonne auprès du précollecteur de sa zone (calcul PostGIS)',
    async jouer(db, s) {
      const u = await creerCompte(db, `nouveau.${Date.now()}@test.cm`);
      const id = await comme(db, u, (tx) =>
        valeur(tx, `select public.souscrire_client($1, $2, 'Famille Ewondo', '677000000', 'Rue 1', 'Nsam', 3.85, 11.5)`, [s.entA, s.plan]));
      if (!id) throw new Error('pas de client créé');
    },
  },
  {
    titre: 'Liste d’attente : le gérant voit la demande (position approchée) et la prend',
    async jouer(db, s) {
      // Depuis 20261114000022, la liste est réservée aux précollecteurs vérifiés :
      // le dossier de A est validé le temps du parcours.
      const reservee = await avec0022(db);
      if (reservee) await db.query(`update public.entreprises set dossier_statut = 'valide' where id = $1`, [s.entA]);
      try {
        const r = await comme(db, s.gerantA, (tx) => tx.query(`select id, lat from public.demandes_ouvertes()`));
        if (!r.rows.length) throw new Error('liste vide');
        const client = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.prendre_demande($1)`, [r.rows[0].id]));
        const adresse = await comme(db, s.gerantA, (tx) => valeur(tx, `select adresse from public.clients where id = $1`, [client]));
        if (!adresse?.includes('Porte bleue')) throw new Error('adresse non transmise à la prise en charge');
      } finally {
        if (reservee) await db.query(`update public.entreprises set dossier_statut = 'incomplet' where id = $1`, [s.entA]);
      }
    },
  },
  {
    titre: 'Invitation employé : aperçu anonyme (saisie libre), puis adhésion',
    async jouer(db, s) {
      const fiche = await comme(db, s.gerantA, (tx) => valeur(tx, `insert into public.employes (entreprise_id, nom) values ($1, 'Nouvelle recrue') returning id`, [s.entA]));
      const code = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.creer_invitation_employe($1)`, [fiche]));
      const saisie = `${code.slice(0, 5).toLowerCase()}-${code.slice(5)}`;
      const r = await comme(db, 'anon', (tx) => tx.query(`select valide from public.apercu_invitation($1)`, [saisie]));
      if (!r.rows[0]?.valide) throw new Error(`aperçu refusé pour ${saisie}`);
      const u = await creerCompte(db, `recrue.${Date.now()}@test.cm`);
      await comme(db, u, (tx) => tx.query(`select public.rejoindre_entreprise($1)`, [saisie]));
    },
  },
  {
    titre: 'Mairie : supervision et contrôle de chevauchement des zones (ST_Area géographique)',
    async jouer(db, s) {
      await comme(db, s.mairie, async (tx) => {
        const z = await tx.query(`select * from public.supervision_zones()`);
        if (!z.rows.length) throw new Error('supervision vide');
        const c = await tx.query(`select * from public.zones_en_conflit($1)`, [JSON.stringify(CONTOUR_Z)]);
        if (!c.rows.length || !(c.rows[0].recouvrement_m2 > 0)) throw new Error('chevauchement non calculé');
      });
    },
  },
  {
    titre: 'Administrateur : demande d’accès Mairie (e-mail du compte) puis validation',
    async jouer(db, s) {
      await comme(db, s.victime, (tx) => tx.query(`select public.demander_acces_mairie(null, 'Chef de service', null, null, null)`));
      const r = await comme(db, s.admin, (tx) => tx.query(`select id, email from public.demandes_acces_a_traiter()`));
      const d = r.rows.find((x) => x.email === 'victime@test.cm');
      if (!d) throw new Error('demande absente ou e-mail inattendu');
      await comme(db, s.admin, (tx) => tx.query(`select public.traiter_demande_acces($1, true)`, [d.id]));
    },
  },
  {
    titre: 'Le gérant annule une facture émise, change le statut d’un incident, modifie une fiche',
    async jouer(db, s) {
      const client = await clientNeufA(db, s, 'Foyer facture annulée');
      await comme(db, s.gerantA, async (tx) => {
        const f = await valeur(tx, `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
          values ($1, $2, current_date, current_date + 30, 3500, current_date + 7) returning id`, [s.entA, client]);
        await tx.query(`update public.factures set statut = 'annulee' where id = $1`, [f]);
        await tx.query(`update public.incidents_precollecte set statut = 'resolu' where id = $1`, [s.incidentA]);
        await tx.query(`update public.clients set nom = 'Foyer A modifié', telephone = '677112233' where id = $1`, [s.clientA]);
        await tx.query(`update public.entreprises set nom = 'Entreprise A SARL' where id = $1`, [s.entA]);
        await tx.query(`update public.profiles set nom_complet = 'Gérant A' where id = $1`, [s.gerantA]);
      });
      // La Mairie de Yaoundé III rouvre l'incident de A (précollecteur de sa commune).
      const traite = await comme(db, s.mairie, (tx) =>
        valeur(tx, `update public.incidents_precollecte set statut = 'en_cours' where id = $1 returning id`, [s.incidentA]));
      if (traite !== s.incidentA) throw new Error('la Mairie n’a pas pu traiter l’incident de son précollecteur');
    },
  },
  {
    // Comme `chargerDemoAction` : des abonnés de démonstration, avant la
    // validation du dossier (0026). Depuis 0031, seuls ceux-là reçoivent des
    // passages « réalisés » écrits d'un bloc ; voir l'attaque `passages-en-direct`.
    titre: 'Données de démonstration : tournée passée, équipe et passages écrits d’un bloc',
    async jouer(db, s) {
      await comme(db, s.gerantB, async (tx) => {
        const demo = await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id, est_demo) values ($1, 'Foyer (démo)', $2, true) returning id`, [s.entB, s.plan]);
        const t = await valeur(tx, `insert into public.tournees_precollecte (entreprise_id, date, tricycle_id, employe_id, statut, notes)
          values ($1, current_date - 3, $2, $3, 'terminee', 'démo') returning id`, [s.entB, s.tricycleB, s.employeB]);
        await tx.query(`insert into public.tournee_equipe (tournee_id, employe_id, entreprise_id) values ($1, $2, $3)`, [t, s.employeB, s.entB]);
        await tx.query(`insert into public.collectes (entreprise_id, tournee_id, client_id, date_prevue, employe_id, statut, realisee_at)
          values ($1, $2, $3, current_date - 3, $4, 'realisee', now())`, [s.entB, t, demo, s.employeB]);
        await tx.query(`insert into public.tricycle_employes (tricycle_id, employe_id) values ($1, $2)`, [s.tricycleB, s.employeB]);
        // « Supprimer la démo » : la fiche, puis la tournée (passages emportés).
        await tx.query(`delete from public.clients where id = $1`, [demo]);
        await tx.query(`delete from public.tournees_precollecte where id = $1`, [t]);
      });
    },
  },
  {
    titre: 'Gestes faits hors ligne puis envoyés : l’heure du terrain est gardée, l’heure de réception notée à part',
    async jouer(db, s) {
      if (!(await valeur(db, `select to_regprocedure('public.pointer_passage(uuid, text, text, timestamptz)') is not null`))) return;
      const ids = await comme(db, s.gerantA, async (tx) => {
        const t = await valeur(tx, `insert into public.tournees_precollecte (entreprise_id, date) values ($1, current_date) returning id`, [s.entA]);
        await tx.query(`insert into public.tournee_equipe (tournee_id, employe_id, entreprise_id) values ($1, $2, $3)`, [t, s.employeA, s.entA]);
        const c1 = await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id) values ($1, 'Foyer hors ligne 1', $2) returning id`, [s.entA, s.plan]);
        const c2 = await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id) values ($1, 'Foyer hors ligne 2', $2) returning id`, [s.entA, s.plan]);
        const co = await valeur(tx, `insert into public.collectes (entreprise_id, tournee_id, client_id) values ($1, $2, $3) returning id`, [s.entA, t, c1]);
        const code2 = await valeur(tx, `select code from public.clients where id = $1`, [c2]);
        return { t, co, code2 };
      });
      await comme(db, s.employe, async (tx) => {
        // Pointé il y a 2 h (hors ligne), envoyé maintenant.
        await tx.query(`select public.pointer_passage($1, 'realisee', null, now() - interval '2 hours')`, [ids.co]);
        // Heure absurde (demain) : remplacée par l'heure du serveur. Rejoué deux fois : un seul passage.
        await tx.query(`select public.scanner_passage($1, $2, now() + interval '1 day')`, [ids.t, ids.code2]);
        const r = await valeur(tx, `select public.scanner_passage($1, $2, now() - interval '1 hour')`, [ids.t, ids.code2]);
        if (!r.deja_fait) throw new Error('scan rejoué : « déjà fait » attendu');
      });
      const p = (await db.query(
        `select extract(epoch from now() - realisee_at)::int as age, enregistre_at is not null as recu from public.collectes where id = $1`, [ids.co])).rows[0];
      if (Math.abs(p.age - 7200) > 120 || !p.recu) throw new Error(`pointage : âge ${p.age} s, reçu ${p.recu}`);
      const q = (await db.query(
        `select count(*)::int n, max(abs(extract(epoch from now() - co.realisee_at)))::int ecart from public.collectes co join public.clients c on c.id = co.client_id where c.code = $1`, [ids.code2])).rows[0];
      if (q.n !== 1 || q.ecart > 60) throw new Error(`scan : ${q.n} passage(s), écart ${q.ecart} s`);
    },
  },
  {
    titre: 'Paiement en ligne (si la migration 0008 est présente) : lien, puis confirmation par le serveur',
    async jouer(db, s) {
      if (!(await valeur(db, `select to_regclass('public.paiements_en_ligne') is not null`))) return;
      const jeton = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.creer_lien_paiement($1)`, [s.factureA]));
      if (!jeton) throw new Error('pas de lien');
      const reste = await valeur(db, `select f.montant_fcfa - coalesce((select sum(montant_fcfa) from public.paiements_clients p where p.facture_id = f.id and p.statut in ('valide','a_valider')), 0) from public.factures f where f.id = $1`, [s.factureA]);
      await comme(db, 'service', async (tx) => {
        await tx.query(`insert into public.paiements_en_ligne (entreprise_id, client_id, facture_id, reference, fournisseur, canal, telephone, montant_fcfa, origine)
          values ($1, $2, $3, 'REF-TEST-1', 'simulation', 'cm.mtn', '677000000', $4, 'lien')`, [s.entA, s.clientA, s.factureA, reste]);
        await tx.query(`select public.enregistrer_paiement_en_ligne('REF-TEST-1')`);
      });
      const st = await valeur(db, `select statut from public.factures where id = $1`, [s.factureA]);
      if (st !== 'payee') throw new Error(`facture ${st}`);
    },
  },
  {
    titre: 'Paiement en ligne après des espèces : le reste dû est imputé, le trop-perçu noté « à rembourser » ; notification rejouée sans effet',
    async jouer(db, s) {
      if (!(await avec0023(db))) return;
      const { client, facture } = await comme(db, s.gerantA, (tx) => factureNeuveA(tx, s, 'Foyer trop-perçu'));
      // 1 000 FCFA encaissés en espèces par le gérant pendant que l'abonné valide 3 500 en ligne.
      await comme(db, s.gerantA, (tx) => tx.query(`select public.encaisser_especes($1, 1000)`, [client]));
      await comme(db, 'service', async (tx) => {
        await demandeEnLigne(tx, { reference: 'TROP-PERCU-1', entreprise: s.entA, client, facture, origine: 'lien' });
        await tx.query(`select public.enregistrer_paiement_en_ligne('TROP-PERCU-1')`);
        await tx.query(`select public.enregistrer_paiement_en_ligne('TROP-PERCU-1')`);
      });
      const t = (await db.query(
        `select statut, a_rembourser_fcfa, message, paiement_id is not null as impute from public.paiements_en_ligne where reference = 'TROP-PERCU-1'`)).rows[0];
      if (t.statut !== 'reussi' || t.a_rembourser_fcfa !== 1000 || !t.impute || !/1000 FCFA à rembourser/.test(t.message ?? '')) {
        throw new Error(`transaction : ${JSON.stringify(t)}`);
      }
      const p = (await db.query(
        `select count(*)::int n, coalesce(sum(montant_fcfa), 0)::int total from public.paiements_clients where facture_id = $1 and statut = 'valide'`,
        [facture])).rows[0];
      if (p.n !== 2 || p.total !== 3500) throw new Error(`encaissements : ${JSON.stringify(p)}`);
      const st = await valeur(db, `select statut from public.factures where id = $1`, [facture]);
      if (st !== 'payee') throw new Error(`facture ${st}`);
    },
  },
  {
    titre: 'Paiement en ligne : une demande terminée (expirée, échouée) laisse partir la suivante sur la même facture',
    async jouer(db, s) {
      if (!(await avec0023(db))) return;
      const { client, facture } = await comme(db, s.gerantA, (tx) => factureNeuveA(tx, s, 'Foyer deuxième essai'));
      await comme(db, 'service', async (tx) => {
        await demandeEnLigne(tx, { reference: 'ESSAI-1', entreprise: s.entA, client, facture });
        await tx.query(`update public.paiements_en_ligne set statut = 'expire', termine_at = now() where reference = 'ESSAI-1'`);
        await demandeEnLigne(tx, { reference: 'ESSAI-2', entreprise: s.entA, client, facture });
        await tx.query(`update public.paiements_en_ligne set statut = 'echoue', termine_at = now() where reference = 'ESSAI-2'`);
        await demandeEnLigne(tx, { reference: 'ESSAI-3', entreprise: s.entA, client, facture, origine: 'lien' });
      });
      const n = await valeur(db, `select count(*)::int from public.paiements_en_ligne where facture_id = $1`, [facture]);
      if (n !== 3) throw new Error(`${n} demandes`);
    },
  },
  {
    titre: 'Code d’agrément : la Mairie le délivre, le précollecteur le tape à sa façon, le code est consommé ; révocation',
    async jouer(db, s) {
      if (!(await valeur(db, `select to_regclass('public.codes_agrement') is not null`))) return;
      const code = await comme(db, s.mairie, (tx) => valeur(tx, `select public.creer_code_agrement('Propreté Mvog-Ada', '690112233')`));
      const u = await creerCompte(db, `agree.${Date.now()}@test.cm`, 'precollecteur');
      const saisie = `${code.slice(0, 5).toLowerCase()} - ${code.slice(5)}`;
      const ent = await comme(db, u, (tx) => valeur(tx, `select public.creer_mon_entreprise('Propreté Mvog-Ada', p_code => $1)`, [saisie]));
      const c = (await comme(db, s.mairie, (tx) => tx.query(`select id, utilise_par, entreprise_id from public.codes_agrement where code = $1`, [code]))).rows[0];
      if (c?.utilise_par !== u || c?.entreprise_id !== ent) throw new Error('code non consommé');

      await comme(db, s.admin, (tx) => tx.query(`select public.creer_code_agrement('À révoquer', null, $1)`, [s.yde3]));
      const id = await comme(db, s.mairie, (tx) => valeur(tx, `select id from public.codes_agrement where destinataire = 'À révoquer'`));
      await comme(db, s.mairie, (tx) => tx.query(`select public.revoquer_code_agrement($1)`, [id]));
      const utilise = await comme(db, s.mairie, (tx) => tx.query(`select public.revoquer_code_agrement($1)`, [c.id])).then(() => true, () => false);
      if (utilise) throw new Error('un code utilisé ne devrait pas se révoquer');
    },
  },
  {
    titre: 'Un administrateur crée un espace sans code (dépannage)',
    async jouer(db) {
      if (!(await valeur(db, `select to_regclass('public.codes_agrement') is not null`))) return;
      const email = `admin.depannage.${Date.now()}@test.cm`;
      const a = await creerCompte(db, email);
      await promouvoir(db, email, 'admin');
      const ent = await comme(db, a, (tx) => valeur(tx, `select public.creer_mon_entreprise('Démonstration MyKlinTown')`));
      if (!ent) throw new Error('pas d’entreprise');
    },
  },
  {
    titre: 'Carte vide : centrée sur les zones du gérant et de son équipe, la commune de la Mairie, le domicile du ménage ; Yaoundé sinon',
    async jouer(db, s) {
      if (!(await valeur(db, `select to_regprocedure('public.centre_carte()') is not null`))) return;
      const centre = (qui) => comme(db, qui, async (tx) => (await tx.query(`select * from public.centre_carte()`)).rows[0]);
      const attendu = (qui, r, ok) => {
        if (!r || !ok(r)) throw new Error(`${qui} : ${JSON.stringify(r)}`);
      };

      // Gérant A et son employé : emprise de la zone Z.
      for (const [qui, id] of [['gérant A', s.gerantA], ['employé de A', s.employe]]) {
        attendu(qui, await centre(id), (r) => r.origine === 'zones' && r.lat_min === 3.84 && r.lat_max === 3.86 && r.lng_min === 11.49 && r.lng_max === 11.51);
      }
      // Gérant B : ni zone, ni commune, ni client localisé → Yaoundé. Puis sa commune (Douala II).
      attendu('gérant B', await centre(s.gerantB), (r) => r.origine === 'defaut' && r.lat === 3.848 && r.lng === 11.502);
      await db.query(`update public.entreprises set commune_id = (select id from public.communes where code = 'DLA2') where id = $1`, [s.entB]);
      attendu('gérant B (Douala II)', await centre(s.gerantB), (r) => r.origine === 'commune' && r.lat === 4.05 && r.lng === 9.7 && r.zoom === 12);
      await db.query(`update public.entreprises set commune_id = null where id = $1`, [s.entB]);

      // Ménage de la liste d'attente : sa demande (ou sa fiche, une fois prise), arrondie à ≈ 100 m.
      attendu('demandeur', await centre(s.demandeur), (r) => ['demande', 'domicile'].includes(r.origine) && r.lat === 3.851 && r.lng === 11.501);
      // Ménage sans position → Yaoundé.
      attendu('ménage', await centre(s.menage), (r) => r.origine === 'defaut');

      // Mairie de Douala I (demande d'accès acceptée) et de Yaoundé III → leur commune ;
      // commune sans centre → les zones de SA commune ; Mairie sans commune → Yaoundé ;
      // administrateur → toutes les zones.
      const u = await creerCompte(db, `mairie.douala.${Date.now()}@test.cm`);
      await comme(db, u, (tx) => tx.query(`select public.demander_acces_mairie((select id from public.communes where code = 'DLA1'), 'Chef de service hygiène', null, null, null)`));
      const d = await comme(db, s.admin, (tx) => valeur(tx, `select id from public.demandes_acces where user_id = $1`, [u]));
      await comme(db, s.admin, (tx) => tx.query(`select public.traiter_demande_acces($1, true)`, [d]));
      attendu('Mairie de Douala I', await centre(u), (r) => r.origine === 'commune' && r.lat === 4.05 && r.lng === 9.7);
      attendu('Mairie de Yaoundé III', await centre(s.mairie), (r) => r.origine === 'commune' && r.lat === 3.848 && r.lng === 11.502);
      const centreYde3 = (await db.query(`select centre_lat, centre_lng, zoom from public.communes where code = 'YDE3'`)).rows[0];
      await db.query(`update public.communes set centre_lat = null, centre_lng = null where code = 'YDE3'`);
      try {
        attendu('Mairie de Yaoundé III (commune sans centre)', await centre(s.mairie),
          (r) => r.origine === 'zones' && r.lat_min === 3.84 && r.lat_max === 3.86 && r.lng_min === 11.49 && r.lng_max === 11.51);
      } finally {
        await db.query(`update public.communes set centre_lat = $1, centre_lng = $2, zoom = $3 where code = 'YDE3'`,
          [centreYde3.centre_lat, centreYde3.centre_lng, centreYde3.zoom]);
      }
      const sansCommune = `mairie.carte.${Date.now()}@test.cm`;
      const m = await creerCompte(db, sansCommune);
      await promouvoir(db, sansCommune, 'mairie');
      attendu('Mairie sans commune', await centre(m), (r) => r.origine === 'defaut');
      attendu('administrateur', await centre(s.admin), (r) => r.origine === 'zones' && r.lng_min === 9.7 && r.lng_max === 11.51);

      // L'administrateur affine le centre d'une commune.
      await comme(db, s.admin, (tx) => tx.query(`update public.communes set centre_lat = 4.061, centre_lng = 9.736 where code = 'DLA1'`));
      attendu('Mairie de Douala I (centre affiné)', await centre(u), (r) => r.lat === 4.061 && r.lng === 9.736);
    },
  },
  // --- Chantier 4c : chaque Mairie sur sa commune (migration 0016)
  {
    titre: 'Mairie de Douala I : trace, renomme et supprime une zone de sa commune, y affecte son précollecteur puis le retire',
    async jouer(db, s) {
      if (!(await avec0016(db))) return;
      await comme(db, s.mairieDouala, async (tx) => {
        const z = await valeur(tx, `insert into public.zones (nom, commune_id, contour) values ('ZD bis', $1, $2) returning id`, [s.dla1, JSON.stringify(CONTOUR_D2)]);
        const fait = {
          renommee: await valeur(tx, `update public.zones set nom = 'ZD bis renommée' where id = $1 returning id`, [z]),
          affectee: await valeur(tx, `insert into public.zone_affectations (zone_id, entreprise_id) values ($1, $2) returning zone_id`, [z, s.entD]),
          retiree: await valeur(tx, `delete from public.zone_affectations where zone_id = $1 returning zone_id`, [z]),
          supprimee: await valeur(tx, `delete from public.zones where id = $1 returning id`, [z]),
        };
        if (Object.values(fait).some((x) => x !== z)) throw new Error(JSON.stringify(fait));
      });
    },
  },
  {
    titre: 'Supervision de chaque Mairie limitée à sa commune ; les contours des autres restent lisibles (chevauchements)',
    async jouer(db, s) {
      if (!(await avec0016(db))) return;
      await comme(db, s.mairieDouala, async (tx) => {
        const zones = (await tx.query(`select zone_id, commune from public.supervision_zones()`)).rows;
        if (zones.length !== 1 || zones[0].zone_id !== s.zoneD || zones[0].commune !== 'Douala I') throw new Error(`zones : ${JSON.stringify(zones)}`);
        const precos = (await tx.query(`select entreprise_id from public.supervision_precollecteurs()`)).rows.map((r) => r.entreprise_id);
        if (precos.join() !== s.entD) throw new Error(`précollecteurs : ${precos.join()}`);
        const attente = (await tx.query(`select zone_nom from public.demandes_ouvertes()`)).rows.map((r) => r.zone_nom);
        const demandes = (await tx.query(`select zone_nom from public.supervision_demandes()`)).rows.map((r) => r.zone_nom);
        if (attente.join() !== 'ZD' || demandes.join() !== 'ZD') throw new Error(`ménages en attente : ${attente.join()} / ${demandes.join()}`);
        const activite = Number((await tx.query(`select coalesce(sum(prevues), 0) n from public.supervision_activite(4)`)).rows[0].n);
        if (activite < 1) throw new Error('activité de Douala I vide');
        const lisible = await valeur(tx, `select count(*)::int from public.zones where id = $1`, [s.zone]);
        const conflits = (await tx.query(`select id from public.zones_en_conflit($1)`, [JSON.stringify(CONTOUR_Z)])).rows.map((r) => r.id);
        if (lisible !== 1 || !conflits.includes(s.zone)) throw new Error('contour de Yaoundé III illisible : chevauchement non détecté');
      });
      await comme(db, s.mairie, async (tx) => {
        const zones = (await tx.query(`select zone_id from public.supervision_zones()`)).rows.map((r) => r.zone_id);
        const precos = (await tx.query(`select entreprise_id from public.supervision_precollecteurs()`)).rows.map((r) => r.entreprise_id);
        if (!zones.includes(s.zone) || zones.includes(s.zoneD)) throw new Error(`zones de Yaoundé III : ${zones.join()}`);
        if (!precos.includes(s.entA) || precos.includes(s.entD) || precos.includes(s.entB)) throw new Error(`précollecteurs de Yaoundé III : ${precos.join()}`);
        if ((await valeur(tx, `select count(*)::int from public.mairie_communes`)) !== 1) throw new Error('la Mairie lit les rattachements des autres');
      });
    },
  },
  {
    titre: 'Mairie de Douala I : lit son précollecteur, ses incidents et leurs preuves, en traite un ; délivre un code (sa commune par défaut), le révoque',
    async jouer(db, s) {
      if (!(await avec0016(db))) return;
      await comme(db, s.mairieDouala, async (tx) => {
        const n = async (sql, p) => Number((await tx.query(sql, p)).rows[0].n);
        const vus = {
          entreprise: await n(`select count(*) n from public.entreprises where id = $1`, [s.entD]),
          membres: await n(`select count(*) n from public.entreprise_membres where entreprise_id = $1`, [s.entD]),
          tournees: await n(`select count(*) n from public.tournees_precollecte where entreprise_id = $1`, [s.entD]),
          passages: await n(`select count(*) n from public.collectes where entreprise_id = $1`, [s.entD]),
          incidents: await n(`select count(*) n from public.incidents_precollecte where entreprise_id = $1`, [s.entD]),
          preuves: await n(`select count(*) n from storage.objects where bucket_id = 'preuves' and name like $1`, [`${s.entD}/%`]),
        };
        if (Object.values(vus).some((x) => x < 1)) throw new Error(JSON.stringify(vus));
        const traite = await valeur(tx, `update public.incidents_precollecte set statut = 'en_cours' where id = $1 returning id`, [s.incidentD]);
        if (traite !== s.incidentD) throw new Error('incident de son précollecteur non traité');
        const code = await valeur(tx, `select public.creer_code_agrement('Propreté Bonanjo', '699000000')`);
        const ligne = (await tx.query(`select id, commune_id from public.codes_agrement where code = $1`, [code])).rows[0];
        if (ligne?.commune_id !== s.dla1) throw new Error(`code délivré pour ${ligne?.commune_id}`);
        await tx.query(`select public.revoquer_code_agrement($1)`, [ligne.id]);
      });
    },
  },
  {
    titre: 'Précollecteur agréé : son espace prend la commune du code ; seul l’administrateur change cette commune',
    async jouer(db, s) {
      if (!(await avec0016(db))) return;
      const g = await creerCompte(db, `agree.akwa.${Date.now()}@test.cm`, 'precollecteur');
      const code = await comme(db, s.mairieDouala, (tx) => valeur(tx, `select public.creer_code_agrement('Propreté Akwa')`));
      const ent = await comme(db, g, (tx) => valeur(tx, `select public.creer_mon_entreprise('Propreté Akwa', p_commune => $1, p_code => $2)`, [s.yde3, code]));
      if ((await valeur(db, `select commune_id from public.entreprises where id = $1`, [ent])) !== s.dla1) throw new Error('commune du formulaire retenue au lieu de celle du code');
      const vu = await comme(db, s.mairieDouala, (tx) => valeur(tx, `select count(*)::int from public.supervision_precollecteurs() where entreprise_id = $1`, [ent]));
      if (vu !== 1) throw new Error('précollecteur agréé (sans zone encore) invisible de sa Mairie');
      if (await accepte(db, g, `update public.entreprises set commune_id = $2 where id = $1`, [ent, s.yde3])) throw new Error('le gérant a changé sa commune');
      await comme(db, s.admin, (tx) => tx.query(`update public.entreprises set commune_id = $2 where id = $1`, [ent, s.yde3]));
    },
  },
  {
    titre: 'Administrateur : toutes les communes ; comptes Mairie listés (sans commune d’abord), commune ajoutée puis retirée ; demande refusée sans rattachement',
    async jouer(db, s) {
      if (!(await avec0016(db))) return;
      const zonesDe = async (qui) => (await comme(db, qui, (tx) => tx.query(`select zone_id from public.supervision_zones()`))).rows.map((r) => r.zone_id);
      await comme(db, s.admin, async (tx) => {
        const precos = (await tx.query(`select entreprise_id from public.supervision_precollecteurs()`)).rows.map((r) => r.entreprise_id);
        if (![s.entA, s.entB, s.entD].every((e) => precos.includes(e))) throw new Error('l’administrateur ne voit pas tous les précollecteurs');
        const comptes = (await tx.query(`select user_id, email, communes from public.comptes_mairie()`)).rows;
        const codes = (u) => comptes.find((c) => c.user_id === u)?.communes.map((c) => c.code).join();
        if (codes(s.mairie) !== 'YDE3' || codes(s.mairieDouala) !== 'DLA1') throw new Error(JSON.stringify(comptes));
        if (comptes.find((c) => c.user_id === s.mairieDouala).email !== 'mairie.douala@test.cm') throw new Error('e-mail du compte attendu');
        const premierAvec = comptes.findIndex((c) => c.communes.length > 0);
        if (comptes.slice(premierAvec).some((c) => c.communes.length === 0)) throw new Error('comptes sans commune pas en tête');
      });
      const tout = await zonesDe(s.admin);
      if (!tout.includes(s.zone) || !tout.includes(s.zoneD)) throw new Error('l’administrateur ne voit pas toutes les zones');

      // Une Mairie peut suivre deux communes : elle choisit alors celle d'un code.
      await comme(db, s.admin, (tx) => tx.query(`select public.accorder_commune_mairie($1, $2)`, [s.mairieDouala, s.yde3]));
      const deux = await zonesDe(s.mairieDouala);
      if (!deux.includes(s.zone) || !deux.includes(s.zoneD)) throw new Error('commune ajoutée sans effet');
      if (await accepte(db, s.mairieDouala, `select public.creer_code_agrement('Deux communes')`)) throw new Error('code sans commune pour une Mairie de deux communes');
      await comme(db, s.admin, (tx) => tx.query(`select public.retirer_commune_mairie($1, $2)`, [s.mairieDouala, s.yde3]));
      if ((await zonesDe(s.mairieDouala)).includes(s.zone)) throw new Error('commune retirée encore supervisée');

      if (await accepte(db, s.admin, `select public.accorder_commune_mairie($1, $2)`, [s.menage, s.yde3])) throw new Error('commune accordée à un compte ménage');
      if (await accepte(db, s.admin, `select public.retirer_commune_mairie($1, $2)`, [s.mairieDouala, s.yde3])) throw new Error('retrait d’une commune absente accepté');
      if ((await comme(db, s.mairie, (tx) => valeur(tx, `select count(*)::int from public.comptes_mairie()`))) !== 0) throw new Error('une Mairie liste les comptes Mairie');

      const r = await creerCompte(db, `refusee.${Date.now()}@test.cm`);
      await comme(db, r, (tx) => tx.query(`select public.demander_acces_mairie($1, 'Agent', null, null, null)`, [s.dla1]));
      const d = await valeur(db, `select id from public.demandes_acces where user_id = $1`, [r]);
      await comme(db, s.admin, (tx) => tx.query(`select public.traiter_demande_acces($1, false)`, [d]));
      if (await valeur(db, `select exists (select 1 from public.mairie_communes where user_id = $1)`, [r])) throw new Error('demande refusée, compte rattaché');
    },
  },
  {
    titre: 'Indicateurs : chaque Mairie suit sa commune (calcul en direct et relevés) ; l’administrateur, tout le pilote',
    async jouer(db, s) {
      if (!(await avec0016(db))) return;
      const perimetre = async (qui, p) => (await comme(db, qui, (tx) => valeur(tx, `select public.indicateurs_pilote($1)`, [p]))).perimetre;
      const lus = [await perimetre(s.mairieDouala, 'DLA1'), await perimetre(s.mairie, 'YDE3'), await perimetre(s.admin, 'pilote'), await perimetre(s.admin, 'DLA1')];
      if (lus.join() !== 'DLA1,YDE3,pilote,DLA1') throw new Error(lus.join());
      await db.query(`insert into public.kpi_releves (type_periode, debut, fin, perimetre, valeurs, mode)
        values ('semaine', '2020-01-06', '2020-01-12', 'DLA1', '{}', 'auto'), ('semaine', '2020-01-06', '2020-01-12', 'YDE3', '{}', 'auto')`);
      try {
        const vus = (await comme(db, s.mairieDouala, (tx) => tx.query(`select distinct perimetre from public.kpi_releves`))).rows.map((r) => r.perimetre);
        if (vus.join() !== 'DLA1') throw new Error(`relevés lus par la Mairie de Douala I : ${vus.join()}`);
      } finally {
        await db.query(`delete from public.kpi_releves where debut = '2020-01-06'`);
      }
    },
  },
  {
    titre: 'Précollecteur inscrit sans code d’agrément : dossier complété, soumis, refusé puis validé, visible dans l’annuaire ; un NIU changé le renvoie en vérification',
    async jouer(db, s) {
      if (!(await avec0017(db))) return;
      const g = await creerCompte(db, `dossier.${Date.now()}@test.cm`, 'precollecteur');
      if (await accepte(db, g, `select public.inscrire_mon_entreprise('Propreté Ekounou', p_conditions_acceptees => false)`)) {
        throw new Error('inscription acceptée sans la case des conditions');
      }
      const ent = await comme(db, g, (tx) => valeur(tx,
        `select public.inscrire_mon_entreprise('Propreté Ekounou', '690112233', null, 'm 0123-45678901a', 'Votre quartier, propre',
                                               $1::uuid[], array['Ékounou', 'ekounou ', 'Nkolndongo'], true)`, [[s.yde3]]));
      const e = (await db.query(`select niu, quartiers, dossier_statut, commune_id from public.entreprises where id = $1`, [ent])).rows[0];
      if (e.niu !== 'M012345678901A' || e.quartiers.join() !== 'Ékounou,Nkolndongo' || e.dossier_statut !== 'incomplet' || e.commune_id !== s.yde3) {
        throw new Error(JSON.stringify(e));
      }
      const acceptes = await valeur(db, `select count(*)::int from public.acceptations_documents a join public.documents_legaux d on d.id = a.document_id
        where a.user_id = $1 and a.entreprise_id = $2 and d.type in ('cgu_precollecteur', 'charte_precollecteur')`, [g, ent]);
      if (acceptes !== 2) throw new Error(`conditions acceptées : ${acceptes}`);

      const visible = () => comme(db, 'anon', async (tx) =>
        (await tx.query(`select id from public.annuaire_precollecteurs('ekounou')`)).rows.some((r) => r.id === ent));
      if (await visible()) throw new Error('visible avant vérification');
      let message = '';
      await comme(db, g, (tx) => tx.query(`select public.soumettre_mon_dossier()`)).catch((er) => { message = er.message; });
      // Facultative entre 0027 et 0028 seulement : de nouveau exigée depuis 0028
      // (précollecteurs habilités seulement, décision du 27/11/2026).
      const autorisationExigee = !(await avec0027(db)) || !!migration('20261127000028');
      if (!/siège social/.test(message) || /autorisation/.test(message) !== autorisationExigee || !/permis/.test(message)) {
        throw new Error(`pièces manquantes : ${message}`);
      }
      // CNI du responsable exigée depuis 0033.
      const cniExigee = await avec0033(db);
      if (/CNI du responsable/.test(message) !== cniExigee) throw new Error(`CNI du responsable : ${message}`);

      // Comme l'application : le fichier dans le stockage, puis son enregistrement.
      await comme(db, g, async (tx) => {
        await tx.query(`insert into storage.objects (bucket_id, name) values ('dossiers', $1), ('dossiers', $2), ('logos', $3)`,
          [`${ent}/autorisation-yde3.jpg`, `${ent}/permis.pdf`, `${ent}/logo.png`]);
        await tx.query(`update public.entreprises set siege = 'Ekounou, face à l''école publique' where id = $1`, [ent]);
        await tx.query(`select public.enregistrer_piece_dossier('autorisation', $1, $2)`, [`${ent}/autorisation-yde3.jpg`, s.yde3]);
        await tx.query(`select public.enregistrer_piece_dossier('permis', $1)`, [`${ent}/permis.pdf`]);
        await tx.query(`select public.enregistrer_piece_dossier('logo', $1)`, [`${ent}/logo.png`]);
        if (cniExigee) await cniDeposee(tx, ent);
        await tx.query(`select public.soumettre_mon_dossier()`);
      });
      if ((await valeur(db, `select dossier_statut from public.entreprises where id = $1`, [ent])) !== 'soumis') throw new Error('dossier non soumis');
      const lisible = await comme(db, s.admin, (tx) => valeur(tx, `select count(*)::int from storage.objects where bucket_id = 'dossiers' and name like $1`, [`${ent}/%`]));
      if (lisible !== 2) throw new Error(`pièces lisibles par l’administrateur : ${lisible}`);

      if (await accepte(db, s.admin, `select public.statuer_dossier($1, 'refuse')`, [ent])) throw new Error('refus sans motif accepté');
      await comme(db, s.admin, (tx) => tx.query(`select public.statuer_dossier($1, 'refuse', 'Permis illisible')`, [ent]));
      if ((await valeur(db, `select dossier_motif from public.entreprises where id = $1`, [ent])) !== 'Permis illisible') throw new Error('motif perdu');
      await comme(db, g, (tx) => tx.query(`select public.soumettre_mon_dossier()`));
      await comme(db, s.admin, (tx) => tx.query(`select public.statuer_dossier($1, 'valide')`, [ent]));
      if (!(await visible())) throw new Error('invisible après validation');

      const ligne = await comme(db, 'anon', async (tx) => (await tx.query(`select * from public.annuaire_precollecteurs('Ékounou')`)).rows.find((r) => r.id === ent));
      if (ligne?.devise !== 'Votre quartier, propre' || ligne?.logo_path !== `${ent}/logo.png`) throw new Error(JSON.stringify(ligne));
      const parCommune = await comme(db, 'anon', async (tx) =>
        (await tx.query(`select id from public.annuaire_precollecteurs('Yaoundé III')`)).rows.some((r) => r.id === ent));
      if (!parCommune) throw new Error('introuvable par sa commune');

      await comme(db, g, (tx) => tx.query(`update public.entreprises set niu = 'M999999999999Z' where id = $1`, [ent]));
      if ((await valeur(db, `select dossier_statut from public.entreprises where id = $1`, [ent])) !== 'soumis') throw new Error('NIU changé sans nouvelle vérification');
      if (await visible()) throw new Error('encore visible pendant la nouvelle vérification');
    },
  },
  {
    titre: 'Le gérant tient sa vitrine (devise, quartiers) et ses communes ; une commune ajoutée sur un dossier validé le renvoie en vérification',
    async jouer(db, s) {
      if (!(await avec0017(db))) return;
      await comme(db, s.gerantD, (tx) => tx.query(`select public.mettre_a_jour_ma_vitrine('Douala propre', array['Bonanjo', ' akwa  nord'])`));
      let e = (await db.query(`select devise, quartiers from public.entreprises where id = $1`, [s.entD])).rows[0];
      if (e.devise !== 'Douala propre' || e.quartiers.join() !== 'Bonanjo,Akwa Nord') throw new Error(JSON.stringify(e));
      await db.query(`update public.entreprises set dossier_statut = 'valide' where id = $1`, [s.entD]);
      await comme(db, s.gerantD, (tx) => tx.query(`select public.definir_mes_communes($1::uuid[])`, [[s.dla1, s.yde3]]));
      e = (await db.query(`select dossier_statut, commune_id from public.entreprises where id = $1`, [s.entD])).rows[0];
      if (e.dossier_statut !== 'soumis' || e.commune_id !== s.dla1) throw new Error(JSON.stringify(e));
      const n = await valeur(db, `select count(*)::int from public.entreprise_communes where entreprise_id = $1`, [s.entD]);
      if (n !== 2) throw new Error(`communes d’activité : ${n}`);
      // Remise en état : D ne garde que Douala I, dossier incomplet, vitrine vide.
      await comme(db, s.gerantD, (tx) => tx.query(`select public.definir_mes_communes($1::uuid[])`, [[s.dla1]]));
      await comme(db, s.gerantD, (tx) => tx.query(`select public.mettre_a_jour_ma_vitrine(null, '{}')`));
      await db.query(`update public.entreprises set dossier_statut = 'incomplet' where id = $1`, [s.entD]);
    },
  },
  {
    titre: 'Demande de devis : deux précollecteurs vérifiés proposent, l’abonné refuse l’un et accepte l’autre ; il devient client à ce tarif',
    async jouer(db, s) {
      if (!(await avec0018(db))) return;
      await secteurValide(db, s.entA, s.yde3);
      await secteurValide(db, s.entB, s.yde3);
      await devisOuverts(db, true);
      const { u, d } = await abonneAvecDemande(db, s.yde3);
      try {
        // Une seule demande ouverte à la fois.
        if (await accepte(db, u, `select public.deposer_demande_devis($1::jsonb)`, [demandeDevis(s.yde3)])) throw new Error('deux demandes ouvertes');
        const dA = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.proposer_devis($1, 5000, 1, 3, true, 50, 'Passage le matin')`, [d]));
        const dB = await comme(db, s.gerantB, (tx) => valeur(tx, `select public.proposer_devis($1, 4500, 1, 3)`, [d]));
        // Le précollecteur corrige son devis tant qu'il n'a pas de réponse.
        await comme(db, s.gerantA, (tx) => tx.query(`select public.proposer_devis($1, 4800, 1, 3, true, 50, 'Passage le matin')`, [d]));
        const recus = await comme(db, u, async (tx) => (await tx.query(`select devis_id, tarif_fcfa, entreprise_nom, statut from public.mes_devis()`)).rows);
        if (recus.map((r) => r.tarif_fcfa).join() !== '4500,4800' || !recus[0].entreprise_nom.startsWith('Entreprise B') || !recus[1].entreprise_nom.startsWith('Entreprise A')) {
          throw new Error(JSON.stringify(recus));
        }
        await comme(db, u, (tx) => tx.query(`select public.refuser_devis($1)`, [dB]));
        if ((await valeur(db, `select statut from public.demandes_devis where id = $1`, [d])) !== 'devis_recu') throw new Error('demande refermée après un seul refus');
        const client = await comme(db, u, (tx) => valeur(tx, `select public.accepter_devis($1)`, [dA]));
        const c = (await db.query(`select entreprise_id, user_id, nom, telephone, adresse, tarif_fcfa, facturation_mois, passages_semaine, sacs_inclus, sacs_volume_litres, statut, zone_id
                                    from public.clients where id = $1`, [client])).rows[0];
        if (c.entreprise_id !== s.entA || c.user_id !== u || c.tarif_fcfa !== 4800 || c.passages_semaine !== 3 || !c.sacs_inclus
            || c.sacs_volume_litres !== 50 || c.statut !== 'actif' || c.adresse !== 'Portail rouge, face à la station' || c.zone_id !== s.zone) {
          throw new Error(JSON.stringify(c));
        }
        const statuts = (await db.query(`select id, statut from public.devis where demande_id = $1 order by tarif_fcfa`, [d])).rows.map((r) => r.statut).join();
        if (statuts !== 'refuse,accepte') throw new Error(`devis : ${statuts}`);
        // Le précollecteur retenu voit désormais son client, nom et téléphone compris ; l'autre non.
        const voitA = await comme(db, s.gerantA, (tx) => valeur(tx, `select count(*)::int from public.clients where id = $1 and telephone = '699001122'`, [client]));
        const voitB = await comme(db, s.gerantB, (tx) => valeur(tx, `select count(*)::int from public.clients where id = $1`, [client]));
        if (voitA !== 1 || voitB !== 0) throw new Error(`fiche visible : A ${voitA}, B ${voitB}`);
        const vue = (await comme(db, s.gerantA, async (tx) => (await tx.query(`select plan_prix, plan_duree_mois from public.v_clients_statut where id = $1`, [client])).rows))[0];
        if (vue?.plan_prix !== 4800 || vue?.plan_duree_mois !== 1) throw new Error(`vue : ${JSON.stringify(vue)}`);
      } finally {
        await devisOuverts(db, false);
        await effacerDemande(db, d);
        await secteurAnnule(db, [s.entA, s.entB], s.yde3);
      }
    },
  },
  {
    titre: 'Liste d’attente : la demande attend le lancement, le précollecteur vérifié la voit sans pouvoir répondre ; l’abonné la retire',
    async jouer(db, s) {
      if (!(await avec0018(db))) return;
      await secteurValide(db, s.entA, s.yde3);
      await devisOuverts(db, false);
      // Commune obligatoire depuis 20261111000019 : Douala I, où A ne travaille pas.
      const commune = (await avec0019(db)) ? s.dla1 : null;
      const { u, d } = await abonneAvecDemande(db, s.yde3, { commune_id: commune, quartier: 'Ekounou', lat: null, lng: null, position_sur_place: true });
      try {
        // Hors de ses communes, le quartier desservi suffit.
        await comme(db, s.gerantA, (tx) => tx.query(`select public.mettre_a_jour_ma_vitrine(null, array['Ékounou'])`));
        const vue = (await comme(db, s.gerantA, async (tx) => (await tx.query(`select * from public.demandes_devis_ouvertes() where id = $1`, [d])).rows))[0];
        if (!vue || vue.categorie !== 'commerce' || vue.passages_semaine !== 3 || vue.details.type_commerce !== 'boulangerie') throw new Error(JSON.stringify(vue));
        let message = '';
        await comme(db, s.gerantA, (tx) => tx.query(`select public.proposer_devis($1, 3000, 1, 2)`, [d])).catch((e) => { message = e.message; });
        if (!/lancement officiel/.test(message)) throw new Error(`devis avant le lancement : ${message || 'accepté'}`);
        if ((await valeur(db, `select position_sur_place from public.demandes_devis where id = $1`, [d])) !== false) throw new Error('« sur place » sans position');
        await comme(db, u, (tx) => tx.query(`select public.annuler_demande_devis()`));
        if ((await valeur(db, `select statut from public.demandes_devis where id = $1`, [d])) !== 'annulee') throw new Error('demande non retirée');
      } finally {
        await comme(db, s.gerantA, (tx) => tx.query(`select public.mettre_a_jour_ma_vitrine(null, '{}')`));
        await effacerDemande(db, d);
        await secteurAnnule(db, [s.entA], s.yde3);
      }
    },
  },
  {
    titre: 'Migration 0015 rejouée : comptes « enterprise » et « collecteur » convertis en ménage, rôle d’origine gardé, centre affiné conservé',
    async jouer(db) {
      const sql = migration('20261019000015');
      if (!sql) return;
      const partenaire = await creerCompte(db, `ancien.partenaire.${Date.now()}@test.cm`);
      const collecteur = await creerCompte(db, `ancien.collecteur.${Date.now()}@test.cm`);
      // Comme en production : rôles posés avant la migration (SQL Editor).
      await db.query(`update public.profiles set role = 'enterprise' where id = $1`, [partenaire]);
      await db.query(`update public.profiles set role = 'collecteur' where id = $1`, [collecteur]);
      const affine = await valeur(db, `select centre_lat from public.communes where code = 'DLA1'`);

      await db.exec(sql);
      await db.exec(sql);

      const r = (await db.query(
        `select p.role::text as role, r.ancien_role::text as ancien from public.profiles p
           left join securite.roles_retires r on r.user_id = p.id where p.id = any($1) order by p.email`,
        [[partenaire, collecteur]])).rows;
      if (JSON.stringify(r) !== JSON.stringify([{ role: 'citoyen', ancien: 'collecteur' }, { role: 'citoyen', ancien: 'enterprise' }])) {
        throw new Error(JSON.stringify(r));
      }
      const apres = await valeur(db, `select centre_lat from public.communes where code = 'DLA1'`);
      if (apres !== affine) throw new Error(`centre affiné écrasé : ${affine} → ${apres}`);
    },
  },
  {
    titre: 'Délai de grâce et blocage au passage : orange le dernier passage, rouge non servi, hors taux d’exécution',
    async jouer(db, s) {
      if (!(await valeur(db, `select to_regprocedure('public.terrain_blocage_actif()') is not null`))) return;
      const interrupteur = (v) => db.query(`update public.parametres_plateforme set valeur = $1::jsonb where cle = 'terrain_blocage_actif'`, [v]);
      const passage = (id) => db.query(`select statut, motif, refus_abonnement from public.collectes where id = $1`, [id]).then((r) => r.rows[0]);
      try {
        // Foyers de A, couverture payée finie : hier (grâce), il y a 10 jours (expiré),
        // il y a 8 jours (grâce hier, expiré aujourd'hui) ; plus un impayé couvert
        // par des espèces remises à l'employé (à valider), et un expiré hors planning.
        const f = await comme(db, s.gerantA, async (tx) => {
          const foyer = (nom) =>
            valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id) values ($1, $2, $3) returning id`, [s.entA, nom, s.plan]);
          const payee = async (c, finIlYa) => {
            const fac = await valeur(tx, `insert into public.factures (entreprise_id, client_id, plan_id, periode_debut, periode_fin, montant_fcfa, echeance)
              values ($1, $2, $3, public.jour_douala() - $4::int - 29, public.jour_douala() - $4::int, 3500, public.jour_douala() - $4::int - 22) returning id`,
              [s.entA, c, s.plan, finIlYa]);
            await tx.query(`insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode) values ($1, $2, $3, 3500, 'especes')`,
              [fac, s.entA, c]);
          };
          const r = {
            grace: await foyer('Foyer grâce'), expire: await foyer('Foyer expiré'), veille: await foyer('Foyer grâce hier'),
            couvert: await foyer('Foyer espèces à valider'), nonVisite: await foyer('Foyer expiré non visité'), horsPlan: await foyer('Foyer expiré hors planning'),
          };
          await payee(r.grace, 1);
          await payee(r.expire, 10);
          await payee(r.veille, 8);
          await payee(r.nonVisite, 10);
          await payee(r.horsPlan, 10);
          await tx.query(`insert into public.factures (entreprise_id, client_id, plan_id, periode_debut, periode_fin, montant_fcfa, echeance)
            values ($1, $2, $3, public.jour_douala() - 10, public.jour_douala() + 19, 3500, public.jour_douala() - 3)`, [s.entA, r.couvert, s.plan]);
          r.t = await valeur(tx, `insert into public.tournees_precollecte (entreprise_id, date) values ($1, public.jour_douala()) returning id`, [s.entA]);
          await tx.query(`insert into public.tournee_equipe (tournee_id, employe_id, entreprise_id) values ($1, $2, $3)`, [r.t, s.employeA, s.entA]);
          for (const k of ['grace', 'expire', 'veille', 'couvert', 'nonVisite']) {
            r[`co_${k}`] = await valeur(tx, `insert into public.collectes (entreprise_id, tournee_id, client_id, date_prevue) values ($1, $2, $3, public.jour_douala()) returning id`,
              [s.entA, r.t, r[k]]);
          }
          for (const k of ['grace', 'expire', 'veille', 'couvert', 'horsPlan']) r[`code_${k}`] = await valeur(tx, `select code from public.clients where id = $1`, [r[k]]);
          return r;
        });
        // L'employé encaisse les espèces du foyer impayé : « à valider ».
        await comme(db, s.employe, (tx) => tx.query(`select public.encaisser_especes($1, 3500)`, [f.couvert]));

        const vue = async (id) => (await db.query(`select statut_abonnement, consigne_terrain, fin_grace from public.v_clients_statut where id = $1`, [id])).rows[0];
        const attendu = { grace: ['grace', 'servir_rappeler'], expire: ['expire', 'ne_pas_servir'], veille: ['expire', 'ne_pas_servir'], couvert: ['impaye', 'servir_rappeler'] };
        for (const [k, [st, cons]] of Object.entries(attendu)) {
          const v = await vue(f[k]);
          if (v.statut_abonnement !== st || v.consigne_terrain !== cons) throw new Error(`${k} : ${v.statut_abonnement} / ${v.consigne_terrain}`);
        }

        // Blocage ÉTEINT (par défaut) : le scan sert, comme avant.
        const sansBlocage = await comme(db, s.employe, (tx) => valeur(tx, `select public.scanner_passage($1, $2)`, [f.t, f.code_expire]));
        if (sansBlocage.refuse !== false || (await passage(f.co_expire)).statut !== 'realisee') throw new Error('blocage éteint : le passage devait être servi');
        await comme(db, s.gerantA, (tx) => tx.query(`select public.pointer_passage($1, 'prevue')`, [f.co_expire]));

        // Blocage ALLUMÉ.
        await interrupteur('1');
        await comme(db, s.employe, async (tx) => {
          const g = await valeur(tx, `select public.scanner_passage($1, $2)`, [f.t, f.code_grace]);
          if (g.refuse || g.consigne !== 'servir_rappeler' || g.statut_abonnement !== 'grace') throw new Error(`grâce : ${JSON.stringify(g)}`);
          const e = await valeur(tx, `select public.scanner_passage($1, $2)`, [f.t, f.code_expire]);
          if (!e.refuse || e.consigne !== 'ne_pas_servir') throw new Error(`expiré : ${JSON.stringify(e)}`);
          const c = await valeur(tx, `select public.scanner_passage($1, $2)`, [f.t, f.code_couvert]);
          if (c.refuse) throw new Error('espèces à valider : le foyer devait être servi');
          // Geste fait hier, hors ligne : jugé au jour d'hier (encore en grâce), donc servi.
          const h = await valeur(tx, `select public.scanner_passage($1, $2, now() - interval '24 hours')`, [f.t, f.code_veille]);
          if (h.refuse || h.statut_abonnement !== 'grace') throw new Error(`geste d'hier : ${JSON.stringify(h)}`);
          // Expiré hors planning : refusé, rien n'est ajouté à la tournée.
          const x = await valeur(tx, `select public.scanner_passage($1, $2)`, [f.t, f.code_horsPlan]);
          if (!x.refuse) throw new Error('hors planning : refus attendu');
        });
        const pe = await passage(f.co_expire);
        if (pe.statut !== 'non_realisee' || pe.motif !== 'Refus / impayé' || !pe.refus_abonnement) throw new Error(`passage refusé : ${JSON.stringify(pe)}`);
        if ((await valeur(db, `select count(*)::int from public.collectes where client_id = $1`, [f.horsPlan])) !== 0) throw new Error('passage hors planning créé pour un foyer à ne pas servir');
        if ((await passage(f.co_grace)).statut !== 'realisee' || (await passage(f.co_veille)).statut !== 'realisee') throw new Error('grâce : passage non servi');

        // « Collecté » refusé pour un foyer à ne pas servir.
        const collecte = await comme(db, s.employe, (tx) => tx.query(`select public.pointer_passage($1, 'realisee')`, [f.co_nonVisite])).then(() => true, () => false);
        if (collecte) throw new Error('« Collecté » accepté pour un foyer à ne pas servir');

        // Fin de tournée : le foyer à ne pas servir, non visité, est noté refusé (pas « non visité »).
        await comme(db, s.employe, (tx) => tx.query(`select public.changer_statut_tournee($1, 'en_cours')`, [f.t]));
        await comme(db, s.employe, (tx) => tx.query(`select public.changer_statut_tournee($1, 'terminee')`, [f.t]));
        const nv = await passage(f.co_nonVisite);
        if (nv.motif !== 'Refus / impayé' || !nv.refus_abonnement) throw new Error(`non visité : ${JSON.stringify(nv)}`);

        // Indicateur : les passages refusés sortent des passages planifiés, comptés à part.
        const k = await valeur(db, `select public.kpi_calculer(public.jour_douala(), public.jour_douala(), 'pilote', 'libre')`);
        const refus = await valeur(db, `select count(*)::int from public.collectes co join public.clients c on c.id = co.client_id
          where co.refus_abonnement and not c.est_demo and co.date_prevue = public.jour_douala()`);
        const dus = await valeur(db, `select count(*)::int from public.collectes co join public.clients c on c.id = co.client_id
          left join public.tournees_precollecte t on t.id = co.tournee_id
          where not c.est_demo and co.date_prevue = public.jour_douala() and t.statut is distinct from 'annulee'
            and co.statut <> 'prevue' and not co.refus_abonnement`);
        if (k.taux_execution.exclus_refus !== refus || refus < 2 || k.taux_execution.den !== dus) {
          throw new Error(`KPI : ${JSON.stringify(k.taux_execution)} (refus ${refus}, passages dus ${dus})`);
        }
      } finally {
        await interrupteur('0');
      }
    },
  },
  // --- Chantier 3 : charte et contrat, facture conforme (migration 0014)
  {
    titre: 'Charte en ligne : le ménage accepte charte et contrat une seule fois ; son précollecteur voit l’acceptation horodatée',
    async jouer(db, s) {
      if (!(await avec0014(db))) return;
      const avant = (await comme(db, s.menage, (tx) => tx.query(`select type from public.documents_a_accepter()`))).rows;
      if (avant.length !== 2) throw new Error(`à accepter : ${JSON.stringify(avant)}`);
      const n1 = await comme(db, s.menage, (tx) => valeur(tx, `select public.accepter_documents(array['charte_menage', 'contrat_menage'])`));
      const n2 = await comme(db, s.menage, (tx) => valeur(tx, `select public.accepter_documents(array['contrat_menage', 'charte_menage'])`));
      if (n1 !== 2 || n2 !== 0) throw new Error(`acceptations ajoutées : ${n1} puis ${n2}`);
      const reste = await comme(db, s.menage, (tx) => valeur(tx, `select count(*)::int from public.documents_a_accepter()`));
      if (reste !== 0) throw new Error(`encore ${reste} document(s) à accepter`);
      const etat = (await comme(db, s.gerantA, (tx) => tx.query(`select type, acceptee, mode, accepte_at from public.charte_du_client($1)`, [s.clientA]))).rows;
      if (etat.length !== 2 || !etat.every((x) => x.acceptee && x.mode === 'en_ligne' && x.accepte_at)) throw new Error(JSON.stringify(etat));
      const lues = await comme(db, s.menage, (tx) => valeur(tx, `select count(*)::int from public.acceptations_documents`));
      if (lues !== 2) throw new Error(`le ménage lit ${lues} acceptation(s)`);
    },
  },
  {
    titre: 'Charte remise sur papier : le gérant, puis l’employé, l’enregistrent pour des ménages sans compte',
    async jouer(db, s) {
      if (!(await avec0014(db))) return;
      const [c1, c2] = await comme(db, s.gerantA, async (tx) => [
        await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id) values ($1, 'Foyer papier 1', $2) returning id`, [s.entA, s.plan]),
        await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id) values ($1, 'Foyer papier 2', $2) returning id`, [s.entA, s.plan]),
      ]);
      await comme(db, s.gerantA, (tx) => tx.query(`select public.accepter_documents(array['charte_menage'], $1)`, [c1]));
      await comme(db, s.employe, (tx) => tx.query(`select public.accepter_documents(array['charte_menage', 'contrat_menage'], $1)`, [c2]));
      const etat = async (c) => Object.fromEntries((await comme(db, s.gerantA, (tx) => tx.query(`select type, acceptee, mode from public.charte_du_client($1)`, [c]))).rows.map((x) => [x.type, x]));
      const e1 = await etat(c1);
      if (!e1.charte_menage?.acceptee || e1.charte_menage.mode !== 'remise_papier' || e1.contrat_menage?.acceptee) throw new Error(JSON.stringify(e1));
      const e2 = await etat(c2);
      if (!e2.charte_menage?.acceptee || !e2.contrat_menage?.acceptee) throw new Error(JSON.stringify(e2));
      const auteur = await valeur(db, `select auteur_id from public.acceptations_documents where client_id = $1 limit 1`, [c2]);
      if (auteur !== s.employe) throw new Error('auteur de la remise papier non tracé');
    },
  },
  {
    titre: 'Numérotation par émetteur : A et B ont chacun leur 00001, sans trou (une émission abandonnée ne consomme pas de numéro)',
    async jouer(db, s) {
      if (!(await avec0014(db))) return;
      const annee = await valeur(db, `select extract(year from (now() at time zone 'Africa/Douala'))::int`);
      const prefixe = (e) => valeur(db, `select prefixe_facture from public.entreprises where id = $1`, [e]);
      const [pA, pB] = [await prefixe(s.entA), await prefixe(s.entB)];
      if (!/^F\d{3,}$/.test(pA) || pA === pB) throw new Error(`préfixes ${pA} / ${pB}`);
      const numero = (f) => valeur(db, `select numero from public.factures where id = $1`, [f]);
      const [nA, nB] = [await numero(s.factureA), await numero(s.factureB)];
      if (nA !== `${pA}-${annee}-00001` || nB !== `${pB}-${annee}-00001`) throw new Error(`premières factures : ${nA} / ${nB}`);

      const emettre = (tx) => tx.query(
        `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance, numero)
         values ($1, $2, current_date, current_date + 30, 3500, current_date + 7, 'F-CHOISI-PAR-MOI') returning numero, sequence`, [s.entA, s.clientA]);
      const max = () => valeur(db, `select max(sequence) from public.factures where entreprise_id = $1 and exercice = $2`, [s.entA, annee]);
      const avant = await max();
      await comme(db, s.gerantA, async (tx) => {
        await emettre(tx);
        throw new Error('abandon');
      }).catch(() => {});
      const f = (await comme(db, s.gerantA, emettre)).rows[0];
      if (f.sequence !== avant + 1 || f.numero !== `${pA}-${annee}-${String(avant + 1).padStart(5, '0')}`) {
        throw new Error(`après abandon : ${f.numero} (rang ${f.sequence}, précédent ${avant})`);
      }
      const rangs = (await db.query(`select sequence from public.factures where entreprise_id = $1 and exercice = $2 and sequence is not null order by 1`, [s.entA, annee])).rows.map((r) => r.sequence);
      if (rangs.some((x, i) => x !== i + 1)) throw new Error(`numérotation trouée : ${rangs.join(',')}`);
    },
  },
  {
    titre: 'Facture conforme : HT + TVA = TTC selon le taux paramétré, instantanés de l’émetteur et du client gardés',
    async jouer(db, s) {
      if (!(await avec0014(db))) return;
      await comme(db, s.gerantA, (tx) => tx.query(`update public.entreprises set niu = 'M012345678901A', rccm = 'RC/YAO/2026/B/0001', adresse_fiscale = 'BP 100 Yaoundé' where id = $1`, [s.entA]));
      await comme(db, s.admin, (tx) => tx.query(`update public.parametres_plateforme set valeur = '0.1925' where cle = 'facturation_tva_taux'`));
      const client = await clientNeufA(db, s, 'Foyer conforme');
      const code = await valeur(db, `select code from public.clients where id = $1`, [client]);
      const f = await comme(db, s.gerantA, async (tx) => (await tx.query(
        `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
         values ($1, $2, current_date, current_date + 30, 3500, current_date + 7)
         returning id, montant_ht_fcfa, montant_tva_fcfa, tva_taux, emetteur, destinataire`, [s.entA, client])).rows[0]);
      await comme(db, s.admin, (tx) => tx.query(`update public.parametres_plateforme set valeur = '0' where cle = 'facturation_tva_taux'`));
      if (f.montant_ht_fcfa !== 2935 || f.montant_tva_fcfa !== 565 || Number(f.tva_taux) !== 0.1925) throw new Error(JSON.stringify(f));
      if (f.emetteur.niu !== 'M012345678901A' || f.emetteur.mention_tva !== 'TVA non applicable' || f.destinataire.code !== code) {
        throw new Error(JSON.stringify({ emetteur: f.emetteur, destinataire: f.destinataire }));
      }
      // L'entreprise change de NIU : la facture déjà émise garde l'ancien.
      await comme(db, s.gerantA, (tx) => tx.query(`update public.entreprises set niu = 'M999999999999Z' where id = $1`, [s.entA]));
      if ((await valeur(db, `select emetteur ->> 'niu' from public.factures where id = $1`, [f.id])) !== 'M012345678901A') throw new Error('instantané modifié');
    },
  },
  {
    titre: 'Annulation tracée : motif, date et auteur gardés',
    async jouer(db, s) {
      if (!(await avec0014(db))) return;
      const client = await clientNeufA(db, s, 'Foyer annulation tracée');
      const id = await comme(db, s.gerantA, async (tx) => {
        const f = await valeur(tx, `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
          values ($1, $2, current_date, current_date + 30, 3500, current_date + 7) returning id`, [s.entA, client]);
        await tx.query(`update public.factures set statut = 'annulee', motif_annulation = '  Doublon de facture  ', annulee_par = $2 where id = $1`, [f, s.victime]);
        return f;
      });
      const r = (await db.query(`select annulee_at, annulee_par, motif_annulation from public.factures where id = $1`, [id])).rows[0];
      if (!r.annulee_at || r.annulee_par !== s.gerantA || r.motif_annulation !== 'Doublon de facture') throw new Error(JSON.stringify(r));
    },
  },
  {
    titre: 'Démonstration : facture DEMO-…, hors numérotation réelle, supprimée avec sa fiche',
    async jouer(db, s) {
      if (!(await avec0014(db))) return;
      const compteur = () => valeur(db, `select coalesce(sum(dernier), 0)::int from public.factures_compteurs where entreprise_id = $1`, [s.entA]);
      const avant = await compteur();
      const r = await comme(db, s.gerantA, async (tx) => {
        const c = await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id, est_demo) values ($1, 'Famille démo', $2, true) returning id`, [s.entA, s.plan]);
        const f = (await tx.query(`insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
          values ($1, $2, current_date, current_date + 30, 3500, current_date + 7) returning numero, sequence, est_demo`, [s.entA, c])).rows[0];
        await tx.query(`insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode)
          select id, entreprise_id, client_id, 3500, 'especes' from public.factures where client_id = $1`, [c]);
        return { c, f };
      });
      if (!r.f.numero.startsWith('DEMO-') || r.f.sequence !== null || !r.f.est_demo) throw new Error(JSON.stringify(r.f));
      if ((await compteur()) !== avant) throw new Error('la démonstration a consommé un numéro réel');
      await comme(db, s.gerantA, (tx) => tx.query(`delete from public.clients where id = $1`, [r.c]));
      if (await valeur(db, `select exists (select 1 from public.factures where client_id = $1)`, [r.c])) throw new Error('facture de démonstration restée');
    },
  },
  {
    titre: 'Purge des données de test (clé de service) : entreprise mkt.test.… vidée ou fiches ciblées, compteur remis à zéro',
    async jouer(db) {
      if (!(await avec0014(db))) return;
      const g = await creerCompte(db, `mkt.test.purge.${Date.now()}@gmail.com`, 'precollecteur');
      const ent = await creerEntreprise(db, g, 'Test Purge');
      const plan = await valeur(db, `select id from public.plans_tarifaires where code = 'MENSUEL'`);
      const clientFacture = async (tx, nom) => {
        const c = await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id) values ($1, $2, $3) returning id`, [ent, nom, plan]);
        await tx.query(`insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
          values ($1, $2, current_date, current_date + 30, 3500, current_date + 7)`, [ent, c]);
        return c;
      };
      const [c1, c2] = await comme(db, g, async (tx) => [await clientFacture(tx, 'Foyer purge 1'), await clientFacture(tx, 'Foyer purge 2')]);

      // Même un gérant de test ne supprime pas un client facturé par l'API…
      await comme(db, g, (tx) => tx.query(`delete from public.clients where id = $1`, [c1])).catch(() => {});
      if (!(await valeur(db, `select exists (select 1 from public.clients where id = $1)`, [c1]))) throw new Error('client facturé supprimé par l’API');
      // … la clé de service, si : d'abord une fiche ciblée, puis tout.
      if ((await comme(db, 'service', (tx) => valeur(tx, `select public.purger_donnees_de_test($1, $2)`, [ent, [c1]]))) !== 1) throw new Error('purge ciblée');
      if (!(await valeur(db, `select exists (select 1 from public.clients where id = $1)`, [c2]))) throw new Error('purge ciblée trop large');
      if ((await comme(db, 'service', (tx) => valeur(tx, `select public.purger_donnees_de_test($1)`, [ent]))) !== 1) throw new Error('purge complète');
      if (await valeur(db, `select exists (select 1 from public.factures_compteurs where entreprise_id = $1)`, [ent])) throw new Error('compteur non remis à zéro');
      const n = await comme(db, g, (tx) => clientFacture(tx, 'Foyer après purge').then((c) => valeur(tx, `select numero from public.factures where client_id = $1`, [c])));
      if (!n.endsWith('-00001')) throw new Error(`après purge : ${n}`);
    },
  },
  {
    titre: 'Nouvelle version du contrat : brouillon modifiable, puis publiée et à accepter de nouveau',
    async jouer(db, s) {
      if (!(await avec0014(db))) return;
      await comme(db, s.admin, async (tx) => {
        const id = await valeur(tx, `insert into public.documents_legaux (type, version, titre, contenu) values ('contrat_menage', 2, 'Contrat d''abonnement', '## Parties\nBrouillon') returning id`);
        await tx.query(`update public.documents_legaux set contenu = '## Parties\nTexte définitif' where id = $1`, [id]);
        await tx.query(`update public.documents_legaux set publie_at = now(), provisoire = false where id = $1`, [id]);
      });
      const a = (await comme(db, s.menage, (tx) => tx.query(`select type, version from public.documents_a_accepter()`))).rows;
      if (a.length !== 1 || a[0].type !== 'contrat_menage' || a[0].version !== 2) throw new Error(JSON.stringify(a));
      const e = (await comme(db, s.gerantA, (tx) => tx.query(`select acceptee, version, version_acceptee from public.charte_du_client($1) where type = 'contrat_menage'`, [s.clientA]))).rows[0];
      if (e?.acceptee || e?.version !== 2 || e?.version_acceptee !== 1) throw new Error(JSON.stringify(e));
      // Lisible par tous dès sa publication.
      const publique = await comme(db, 'anon', (tx) => valeur(tx, `select count(*)::int from public.documents_legaux where type = 'contrat_menage' and version = 2`));
      if (publique !== 1) throw new Error('version publiée invisible du public');
    },
  },
  {
    titre: 'Compte supprimé : ses annulations et ses publications restent, sans auteur (le reste demeure figé)',
    async jouer(db, s) {
      if (!(await avec0014(db))) return;
      // Un gérant annule une facture, un administrateur publie une version ; puis leurs comptes sont supprimés.
      const g = await creerCompte(db, `gerant.parti.${Date.now()}@test.cm`, 'precollecteur');
      const ent = await creerEntreprise(db, g, 'Entreprise du gérant parti');
      const f = await comme(db, g, async (tx) => {
        const c = await valeur(tx, `insert into public.clients (entreprise_id, nom, plan_id) values ($1, 'Foyer du gérant parti', $2) returning id`, [ent, s.plan]);
        const id = await valeur(tx, `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
          values ($1, $2, current_date, current_date + 30, 3500, current_date + 7) returning id`, [ent, c]);
        await tx.query(`update public.factures set statut = 'annulee', motif_annulation = 'Doublon' where id = $1`, [id]);
        return id;
      });
      const email = `admin.parti.${Date.now()}@test.cm`;
      const a = await creerCompte(db, email);
      await promouvoir(db, email, 'admin');
      const doc = await comme(db, a, async (tx) => {
        const id = await valeur(tx, `insert into public.documents_legaux (type, version, titre, contenu) values ('charte_menage', 70, 'Charte', 'Texte') returning id`);
        await tx.query(`update public.documents_legaux set publie_at = now() where id = $1`, [id]);
        return id;
      });
      await db.query(`delete from auth.users where id = any($1)`, [[g, a]]);
      const r = (await db.query(`select statut, annulee_par, motif_annulation from public.factures where id = $1`, [f])).rows[0];
      if (r?.statut !== 'annulee' || r.annulee_par !== null || r.motif_annulation !== 'Doublon') throw new Error(JSON.stringify(r));
      const d = (await db.query(`select cree_par, publie_at is not null as publie from public.documents_legaux where id = $1`, [doc])).rows[0];
      if (d?.cree_par !== null || !d.publie) throw new Error(JSON.stringify(d));
      // La version reste figée, même sans auteur.
      const reecrite = await accepte(db, s.admin, `update public.documents_legaux set contenu = 'Réécrit' where id = $1`, [doc]);
      if (reecrite) throw new Error('version publiée réécrite après la suppression de son auteur');
    },
  },
  {
    titre: 'Migration 0014 rejouée : préfixes, numéros, montants et documents inchangés',
    async jouer(db) {
      const sql = migration('20261019000014');
      if (!sql) return;
      const photo = async () => JSON.stringify((await db.query(`select
        (select string_agg(prefixe_facture, ',' order by id) from public.entreprises) as prefixes,
        (select string_agg(numero || ':' || montant_ht_fcfa || ':' || exercice, ',' order by id) from public.factures) as factures,
        (select string_agg(type || version || coalesce(publie_at::text, '-'), ',' order by id) from public.documents_legaux) as documents,
        (select string_agg(entreprise_id || ':' || dernier, ',' order by entreprise_id) from public.factures_compteurs) as compteurs`)).rows[0]);
      const avant = await photo();
      await db.exec(sql);
      await db.exec(sql);
      const apres = await photo();
      if (avant !== apres) throw new Error(`avant ${avant}\naprès ${apres}`);
    },
  },
  // En dernier : rétablit aussi ce que les rejeux de 0014 et 0015 ci-dessus ont remis à leur version.
  {
    titre: 'Migration 0016 rejouée : une commune retirée n’est pas rendue ; sur une table vide, reprise des demandes acceptées ; le contrôle liste les Mairies sans commune',
    async jouer(db, s) {
      const sql = migration('20261019000016');
      if (!sql) return;
      const photo = async () => (await db.query(
        `select string_agg(user_id || ':' || commune_id, ',' order by user_id, commune_id) as p from public.mairie_communes`)).rows[0].p;
      // Une Mairie acceptée pour Douala I, dont l'administrateur a ensuite retiré la commune.
      const u = await creerCompte(db, `commune.retiree.${Date.now()}@test.cm`);
      await comme(db, u, (tx) => tx.query(`select public.demander_acces_mairie($1, 'Agent', null, null, null)`, [s.dla1]));
      const d = await valeur(db, `select id from public.demandes_acces where user_id = $1`, [u]);
      await comme(db, s.admin, (tx) => tx.query(`select public.traiter_demande_acces($1, true)`, [d]));
      await comme(db, s.admin, (tx) => tx.query(`select public.retirer_commune_mairie($1, $2)`, [u, s.dla1]));
      // Un précollecteur sans commune, créé avec un code qui en porte une.
      await db.query(`update public.entreprises set commune_id = null where id = $1`, [s.entD]);

      const avant = await photo();
      await db.exec(sql);
      const resultats = await db.exec(sql);
      if ((await photo()) !== avant) throw new Error('rejeu : rattachements modifiés (commune retirée rendue ?)');
      if ((await valeur(db, `select commune_id from public.entreprises where id = $1`, [s.entD])) !== s.dla1) throw new Error('commune du précollecteur non reprise de son code');
      const controle = resultats.at(-1).rows;
      const sansCommune = controle.find((r) => r.controle.startsWith('Comptes Mairie SANS commune'));
      if (sansCommune?.resultat !== 'À VÉRIFIER' || !sansCommune.detail.includes(`commune.retiree.`)) throw new Error(JSON.stringify(sansCommune));
      // Lignes 1, 6 à 9 : la structure (les autres listent ce qui reste à rattacher).
      const autres = controle.filter((r, i) => [1, 6, 7, 8, 9].includes(i + 1) && r.resultat !== 'OK');
      if (autres.length) throw new Error(JSON.stringify(autres));

      // Première exécution (table vide) : chaque demande acceptée redonne sa commune.
      const sauvegarde = (await db.query(`select * from public.mairie_communes`)).rows;
      await db.query(`delete from public.mairie_communes`);
      try {
        await db.exec(sql);
        const repris = (await db.query(`select user_id || ':' || commune_id as l from public.mairie_communes order by 1`)).rows.map((r) => r.l);
        const attendus = (await db.query(`select distinct user_id || ':' || commune_id as l from public.demandes_acces
          where statut = 'acceptee' and commune_id is not null order by 1`)).rows.map((r) => r.l);
        if (repris.join() !== attendus.join() || !repris.includes(`${s.mairieDouala}:${s.dla1}`)) throw new Error(`repris ${repris.join()} / attendus ${attendus.join()}`);
      } finally {
        await db.query(`delete from public.mairie_communes`);
        for (const r of sauvegarde) {
          await db.query(`insert into public.mairie_communes (user_id, commune_id, accorde_at, accorde_par) values ($1, $2, $3, $4)`,
            [r.user_id, r.commune_id, r.accorde_at, r.accorde_par]);
        }
      }
    },
  },
  // Après le rejeu de 0016 : rétablit aussi les fonctions et le garde-fou de 0017.
  {
    titre: 'Migration 0017 rejouée : dossiers, communes d’activité et textes inchangés ; contrôle final « OK »',
    async jouer(db) {
      const sql = migration('20261109000017');
      if (!sql) return;
      const photo = async () => JSON.stringify((await db.query(`select
        (select string_agg(id || ':' || dossier_statut || ':' || array_to_string(quartiers, '|') || ':' || coalesce(devise, '-'), ',' order by id) from public.entreprises) as entreprises,
        (select string_agg(entreprise_id || ':' || commune_id || ':' || coalesce(autorisation_path, '-'), ',' order by entreprise_id, commune_id) from public.entreprise_communes) as communes,
        (select string_agg(type || version, ',' order by type, version) from public.documents_legaux) as documents`)).rows[0]);
      await db.exec(sql);
      const avant = await photo();
      const resultats = await db.exec(sql);
      const apres = await photo();
      if (avant !== apres) throw new Error(`avant ${avant}\naprès ${apres}`);
      const ko = resultats.at(-1).rows.filter((r) => r.resultat !== 'OK');
      if (ko.length) throw new Error(JSON.stringify(ko));
    },
  },
  // Tout à la fin : reprend les formules du jeu de données en tarifs, et les demandes d'abonnement en attente.
  {
    titre: 'Migration 0018 rejouée : tarifs repris des formules à l’identique, demandes en attente reprises, rien ne bouge au second passage ; contrôle « OK »',
    async jouer(db) {
      const sql = migration('20261110000018');
      if (!sql) return;
      const enAttente = (await db.query(`select da.nom from public.demandes_abonnement da
        where da.statut = 'en_attente'
          and not exists (select 1 from public.clients c where c.user_id = da.user_id and c.statut <> 'resilie')
        order by da.nom`)).rows.map((r) => r.nom);
      const premier = await db.exec(sql);
      const ecarts = await valeur(db, `select count(*)::int from public.clients c join public.plans_tarifaires p on p.id = c.plan_id
                                        where c.tarif_fcfa is distinct from p.prix_fcfa or c.facturation_mois <> p.duree_mois`);
      if (ecarts) throw new Error(`${ecarts} tarif(s) différent(s) de la formule`);
      const reprises = (await db.query(`select nom from public.demandes_devis
        where statut = 'en_attente' and categorie = 'residentiel' and nom = any($1) order by nom`, [enAttente])).rows.map((r) => r.nom);
      if (reprises.join() !== enAttente.join()) throw new Error(`demandes reprises : ${reprises.join()} / attendues : ${enAttente.join()}`);
      if ((await valeur(db, `select count(*)::int from public.demandes_abonnement where statut = 'en_attente'`)) !== 0) throw new Error('anciennes demandes encore en attente');
      const photo = async () => JSON.stringify((await db.query(`select
        (select string_agg(id || ':' || coalesce(tarif_fcfa::text, '-') || ':' || facturation_mois, ',' order by id) from public.clients) as clients,
        (select string_agg(id || ':' || statut, ',' order by id) from public.demandes_devis) as demandes,
        (select string_agg(id || ':' || statut, ',' order by id) from public.demandes_abonnement) as anciennes`)).rows[0]);
      const avant = await photo();
      const second = await db.exec(sql);
      if ((await photo()) !== avant) throw new Error('le second passage a modifié les données');
      for (const r of [premier, second]) {
        const ko = r.at(-1).rows.filter((x) => x.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
    },
  },
  // Le rejeu de 0018 vient de remettre ses versions des fonctions : 0019 les rétablit.
  {
    titre: 'Migration 0019 rejouée (après 0018) : routage des devis rétabli, contrôle « OK » sur les lignes 1 à 3, deux fois',
    async jouer(db) {
      const sql = migration('20261111000019');
      if (!sql) return;
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 3 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
    },
  },
  {
    titre: 'Devis : une demande « Nsam » arrive au précollecteur de « Nsam Efoulan », comme le montre l’annuaire, même hors de ses communes ; « Mvog-Mbi » non',
    async jouer(db, s) {
      if (!(await avec0019(db))) return;
      await db.query(`update public.entreprises set dossier_statut = 'valide', quartiers = '{"Nsam Efoulan"}' where id = $1`, [s.entA]);
      // Douala I : aucune commune d'activité de A, seul le quartier compte.
      const { d } = await abonneAvecDemande(db, s.dla1);
      const loin = await abonneAvecDemande(db, s.dla1, { quartier: 'Mvog-Mbi' });
      try {
        const annuaire = await comme(db, 'anon', async (tx) => (await tx.query(`select id from public.annuaire_precollecteurs('Nsam')`)).rows.map((r) => r.id));
        if (!annuaire.includes(s.entA)) throw new Error('annuaire : le précollecteur de « Nsam Efoulan » absent pour « Nsam »');
        const recues = await comme(db, s.gerantA, async (tx) => (await tx.query(`select id from public.demandes_devis_ouvertes()`)).rows.map((r) => r.id));
        if (!recues.includes(d)) throw new Error('demande « Nsam » non reçue par le précollecteur de « Nsam Efoulan »');
        if (recues.includes(loin.d)) throw new Error('demande « Mvog-Mbi » reçue à tort');
      } finally {
        await effacerDemande(db, d);
        await effacerDemande(db, loin.d);
        await db.query(`update public.entreprises set dossier_statut = 'incomplet', quartiers = '{}' where id = $1`, [s.entA]);
      }
    },
  },
  {
    titre: 'Devis sans destinataire : l’équipe MyKlinTown le voit et précise la commune ; le précollecteur vérifié qui y travaille le reçoit',
    async jouer(db, s) {
      if (!(await avec0019(db))) return;
      const yde2 = await valeur(db, `select id from public.communes where code = 'YDE2'`);
      const { d } = await abonneAvecDemande(db, yde2);
      await secteurValide(db, s.entD, s.dla1);
      try {
        const liste = async () => comme(db, s.admin, async (tx) => (await tx.query(`select id, precollecteurs_secteur from public.demandes_devis_a_orienter()`)).rows);
        if (!(await liste()).some((r) => r.id === d)) throw new Error('demande sans destinataire absente de la liste de l’équipe');
        await comme(db, s.admin, (tx) => tx.query(`select public.orienter_demande_devis($1, p_commune => $2)`, [d, s.dla1]));
        const recue = await comme(db, s.gerantD, (tx) => valeur(tx, `select count(*)::int from public.demandes_devis_ouvertes() where id = $1`, [d]));
        if (recue !== 1) throw new Error('demande orientée vers Douala I non reçue par son précollecteur vérifié');
        if ((await liste()).some((r) => r.id === d)) throw new Error('demande orientée encore dans la liste de l’équipe');
      } finally {
        await effacerDemande(db, d);
        await secteurAnnule(db, [s.entD], s.dla1);
      }
    },
  },
  {
    titre: 'Migration 0020 rejouée : contrôle « OK » sur les lignes 1 à 3, deux fois ; arrêt net s’il existe déjà deux factures émises',
    async jouer(db, s) {
      const sql = migration('20261112000020');
      if (!sql) return;
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 3 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
      // Base où deux factures émises coexistent déjà (avant l'index) : la migration s'arrête sans rien modifier.
      const client = await clientNeufA(db, s, 'Foyer doublon ancien');
      await db.exec(`drop index public.factures_une_emise_par_client`);
      try {
        for (let i = 0; i < 2; i++) {
          await db.query(`insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
            values ($1, $2, current_date, current_date + 30, 3500, current_date + 7)`, [s.entA, client]);
        }
        let message = '';
        await db.exec(sql).catch((e) => { message = e.message; });
        // La migration s'est arrêtée dans sa transaction : on la referme, comme le SQL Editor.
        await db.exec(`rollback`).catch(() => {});
        if (!/plusieurs factures « émises »/.test(message)) throw new Error(`migration passée malgré les doublons : ${message || 'aucune erreur'}`);
        if (await avec0020(db)) throw new Error('index créé malgré les doublons');
      } finally {
        await db.query(`update public.factures set statut = 'annulee', motif_annulation = 'Doublon du banc' where client_id = $1 and statut = 'emise'`, [client]);
        await db.exec(sql);
      }
    },
  },
  {
    titre: 'Encaissement : la clé de service (paiement en ligne confirmé) et les espèces de terrain gardent leurs propres règles',
    async jouer(db, s) {
      if (!(await avec0020(db))) return;
      const client = await clientNeufA(db, s, 'Foyer paiement serveur');
      const f = await comme(db, s.gerantA, (tx) => valeur(tx, `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
        values ($1, $2, current_date, current_date + 30, 3500, current_date + 7) returning id`, [s.entA, client]));
      // Espèces de terrain : `encaisser_especes` plafonne déjà au reste dû.
      await comme(db, s.gerantA, (tx) => tx.query(`select public.encaisser_especes($1, 2000)`, [client]));
      // Argent déjà reçu par Notch Pay : enregistré même au-delà du reste (écrit par le serveur).
      await comme(db, 'service', (tx) => tx.query(`insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode, reference)
        values ($1, $2, $3, 3500, 'mtn_momo', 'NP-BANC')`, [f, s.entA, client]));
      if ((await valeur(db, `select statut from public.factures where id = $1`, [f])) !== 'payee') throw new Error('facture non réglée');
    },
  },
  {
    titre: 'Migration 0021 rejouée : contrôle « OK » sur les lignes 1 à 3, deux fois',
    async jouer(db) {
      const sql = migration('20261113000021');
      if (!sql) return;
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 3 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
    },
  },
  {
    titre: 'Rattachement : un essai refusé est tracé et vu par le gérant de la fiche ; le bon téléphone rattache ensuite',
    async jouer(db, s) {
      if (!(await avec0021(db))) return;
      const fiche = await ficheARattacher(db, s, 'Foyer qui se trompe');
      const abonne = await creerCompte(db, `abonne.rattache.${Date.now()}@test.cm`);
      if ((await rattacher(db, abonne, fiche.code, '677000998')) !== null) throw new Error('essai faux : NULL attendu');
      const vus = await comme(db, s.gerantA, (tx) => valeur(tx, `select count(*)::int from public.rattachements_essais where code = $1 and not reussi`, [fiche.code]));
      if (vus !== 1) throw new Error(`le gérant voit ${vus} essai(s) refusé(s) au lieu de 1`);
      if ((await rattacher(db, abonne, fiche.code.toLowerCase(), '+237 677 000 999')) !== fiche.id) throw new Error('bon téléphone refusé');
      if ((await valeur(db, `select user_id from public.clients where id = $1`, [fiche.id])) !== abonne) throw new Error('fiche non rattachée');
    },
  },
  {
    titre: 'Migration 0022 rejouée : contrôle « OK » sur les lignes 1 à 6, deux fois',
    async jouer(db) {
      const sql = migration('20261114000022');
      if (!sql) return;
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 6 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
    },
  },
  {
    // Après les migrations rejouées plus haut (0017 remet l'ancienne revérification du dossier).
    titre: 'Migration 0024 rejouée : contrôle « OK » sur les lignes 1 à 4, deux fois',
    async jouer(db) {
      const sql = migration('20261116000024');
      if (!sql) return;
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 4 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
    },
  },
  {
    titre: 'Liste d’attente : le ménage annule lui-même sa demande en attente',
    async jouer(db, s) {
      const u = await creerCompte(db, `annule.${Date.now()}@test.cm`);
      await comme(db, u, (tx) =>
        tx.query(`select public.deposer_demande_abonnement($1, 'Famille Annule', '699000111', 'Rue 2', 'Nsam', 3.9, 11.6)`, [s.plan]));
      const r = await comme(db, u, (tx) =>
        tx.query(`update public.demandes_abonnement set statut = 'annulee' where user_id = $1 and statut = 'en_attente' returning id`, [u]));
      if (r.rows.length !== 1) throw new Error('annulation refusée');
    },
  },
  {
    titre: 'Dossier validé : changer le téléphone le laisse validé ; changer le nom le renvoie en vérification',
    async jouer(db, s) {
      if (!(await avec0024(db))) return;
      const avant = (await db.query(`select nom, telephone, dossier_statut from public.entreprises where id = $1`, [s.entA])).rows[0];
      const statut = () => valeur(db, `select dossier_statut from public.entreprises where id = $1`, [s.entA]);
      await db.query(`update public.entreprises set dossier_statut = 'valide' where id = $1`, [s.entA]);
      try {
        await comme(db, s.gerantA, (tx) => tx.query(`update public.entreprises set telephone = '677445566' where id = $1`, [s.entA]));
        if ((await statut()) !== 'valide') throw new Error('le téléphone a renvoyé le dossier en vérification');
        await comme(db, s.gerantA, (tx) => tx.query(`update public.entreprises set nom = 'Entreprise A renommée' where id = $1`, [s.entA]));
        if ((await statut()) !== 'soumis') throw new Error('le nom a changé sans nouvelle vérification');
      } finally {
        await db.query(`update public.entreprises set nom = $2, telephone = $3, dossier_statut = $4 where id = $1`,
          [s.entA, avant.nom, avant.telephone, avant.dossier_statut]);
      }
    },
  },
  {
    titre: 'Migration 0025 rejouée : contrôle « OK » sur les lignes 1 à 3, deux fois',
    async jouer(db) {
      const sql = migration('20261117000025');
      if (!sql) return;
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 3 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
    },
  },
  {
    titre: 'Notes internes : écrite sur la fiche, la note part dans la table réservée ; le gérant la relit, la modifie, la retire',
    async jouer(db, s) {
      if (!(await avec0025(db))) return;
      const id = await clientNeufA(db, s, 'Foyer aux notes');
      const note = () => comme(db, s.gerantA, (tx) => valeur(tx, `select notes from public.clients_notes where client_id = $1`, [id]));
      await comme(db, s.gerantA, (tx) => tx.query(`update public.clients set notes = '  Sonner deux fois  ' where id = $1`, [id]));
      if ((await valeur(db, `select notes from public.clients where id = $1`, [id])) !== null) throw new Error('la note est restée sur la fiche');
      if ((await note()) !== 'Sonner deux fois') throw new Error(`note relue : ${await note()}`);
      // Une fiche enregistrée sans note ne retire pas la note existante.
      await comme(db, s.gerantA, (tx) => tx.query(`update public.clients set notes = null, adresse = 'Rue des Notes' where id = $1`, [id]));
      if ((await note()) !== 'Sonner deux fois') throw new Error('la note a disparu à l’enregistrement de la fiche');
      await comme(db, s.gerantA, (tx) => tx.query(`update public.clients_notes set notes = 'Portail vert' where client_id = $1`, [id]));
      if ((await note()) !== 'Portail vert') throw new Error('modification directe refusée');
      const retiree = await comme(db, s.gerantA, (tx) => tx.query(`delete from public.clients_notes where client_id = $1 returning client_id`, [id]));
      if (retiree.rows.length !== 1) throw new Error('retrait de la note refusé');
    },
  },
  {
    titre: 'Migration 0026 rejouée : contrôle « OK » sur les lignes 1 à 3, deux fois',
    async jouer(db) {
      const sql = migration('20261118000026');
      if (!sql) return;
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 3 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
    },
  },
  {
    titre: 'Quartiers : les correspondances utiles tiennent ; l’abonné servi signale avec sa preuve ; la démo se charge avant la validation du dossier',
    async jouer(db, s) {
      if (!(await avec0026(db))) return;
      for (const [a, b] of [['Nsam', 'Nsam Efoulan'], ['Biyem-Assi', 'Biyem'], ['Nkolbisson', 'Nkol'], ['Mvog-Ada', 'Ada'], ['Bo', 'Bo'], ['PK8', 'pk8']]) {
        if (!(await valeur(db, `select public.quartier_correspond($1, $2)`, [a, b]))) throw new Error(`« ${a} » et « ${b} » ne correspondent plus`);
      }
      // Un abonné servi (fiche active, compte rattaché) signale toujours.
      const compte = await creerCompte(db, `abonne.servi.${Date.now()}@test.cm`);
      const fiche = await valeur(db,
        `insert into public.clients (entreprise_id, user_id, nom, telephone, plan_id, statut) values ($1, $2, 'Foyer servi', '677000994', $3, 'actif') returning id`,
        [s.entA, compte, s.plan]);
      if (!(await essaiAnnule(db, compte, async (tx) => !!(await signalerAvecPreuve(tx, s, compte, fiche))))) {
        throw new Error('l’abonné servi ne peut plus signaler');
      }
      // Avant la validation du dossier, la démonstration se charge.
      const avant = await valeur(db, `select dossier_statut from public.entreprises where id = $1`, [s.entA]);
      await db.query(`update public.entreprises set dossier_statut = 'incomplet' where id = $1`, [s.entA]);
      try {
        const demo = await essaiAnnule(db, s.gerantA, async (tx) =>
          !!(await valeur(tx,
            `insert into public.clients (entreprise_id, nom, plan_id, telephone, est_demo) values ($1, 'Foyer (démo)', $2, '677000993', true) returning id`,
            [s.entA, s.plan])));
        if (!demo) throw new Error('la démonstration ne se charge plus avant la validation');
      } finally {
        await db.query(`update public.entreprises set dossier_statut = $2 where id = $1`, [s.entA, avant]);
      }
    },
  },
  {
    titre: 'Migration 0027 rejouée : contrôle « OK » sur les lignes 1 à 5, deux fois, sans rouvrir les Mairies',
    async jouer(db) {
      const sql = migration('20261126000027');
      if (!sql) return;
      const avant = await valeur(db, `select valeur::text from public.parametres_plateforme where cle = 'mairies_actives'`);
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 5 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
      const apres = await valeur(db, `select valeur::text from public.parametres_plateforme where cle = 'mairies_actives'`);
      if (apres !== avant) throw new Error(`rejouer la migration a changé l’interrupteur (${avant} → ${apres})`);
    },
  },
  {
    titre: 'Migration 0028 rejouée : un dossier validé sans l’autorisation d’une commune repart « à compléter » avec le motif ; contrôle « OK » sur les lignes 1 à 3, deux fois',
    async jouer(db, s) {
      const sql = migration('20261127000028');
      if (!sql) return;
      const avant = (await db.query(`select dossier_statut, dossier_motif from public.entreprises where id = $1`, [s.entA])).rows[0];
      // Validé pendant que l'autorisation était facultative (entre 0027 et 0028).
      await db.query(`insert into public.entreprise_communes (entreprise_id, commune_id) values ($1, $2) on conflict do nothing`, [s.entA, s.yde3]);
      await db.query(`update public.entreprise_communes set autorisation_path = null where entreprise_id = $1`, [s.entA]);
      await db.query(`update public.entreprises set dossier_statut = 'valide', dossier_motif = null where id = $1`, [s.entA]);
      try {
        for (let passage = 0; passage < 2; passage++) {
          const controle = (await db.exec(sql)).at(-1).rows;
          const ko = controle.filter((r, i) => i < 3 && r.resultat !== 'OK');
          if (ko.length) throw new Error(JSON.stringify(ko));
          if (passage === 0 && !/^1 dossier/.test(controle[2].detail)) throw new Error(`bilan : ${controle[2].detail}`);
        }
        const apres = (await db.query(`select dossier_statut, dossier_motif from public.entreprises where id = $1`, [s.entA])).rows[0];
        if (apres.dossier_statut !== 'incomplet' || !/autorisation de la commune/.test(apres.dossier_motif ?? '')) throw new Error(JSON.stringify(apres));
      } finally {
        await db.query(`update public.entreprises set dossier_statut = $2, dossier_motif = $3 where id = $1`, [s.entA, avant.dossier_statut, avant.dossier_motif]);
      }
    },
  },
  {
    titre: 'Autorisation de la commune obligatoire : sans elle le dossier ne part pas ; la remplacer sur un dossier validé le renvoie en vérification, le logo non',
    async jouer(db, s) {
      if (!migration('20261127000028')) return;
      const g = await creerCompte(db, `habilite.${Date.now()}@test.cm`, 'precollecteur');
      const ent = await comme(db, g, (tx) => valeur(tx,
        `select public.inscrire_mon_entreprise('Propreté Habilitée', '690112244', null, 'm 0123-45678902b', null, $1::uuid[], array['Nsam'], true)`, [[s.yde3]]));
      await comme(db, g, async (tx) => {
        await tx.query(`insert into storage.objects (bucket_id, name) values ('dossiers', $1), ('dossiers', $2), ('logos', $3)`,
          [`${ent}/permis.pdf`, `${ent}/autorisation-yde3.jpg`, `${ent}/logo.png`]);
        await tx.query(`update public.entreprises set siege = 'Nsam, carrefour' where id = $1`, [ent]);
        await tx.query(`select public.enregistrer_piece_dossier('permis', $1)`, [`${ent}/permis.pdf`]);
      });
      // Le permis seul ne suffit plus.
      let message = '';
      await comme(db, g, (tx) => tx.query(`select public.soumettre_mon_dossier()`)).catch((er) => { message = er.message; });
      if (!/autorisation/.test(message)) throw new Error(`soumis sans autorisation de la commune (${message || 'aucun refus'})`);
      const cniExigee = await avec0033(db);
      await comme(db, g, async (tx) => {
        await tx.query(`select public.enregistrer_piece_dossier('autorisation', $1, $2)`, [`${ent}/autorisation-yde3.jpg`, s.yde3]);
        if (cniExigee) await cniDeposee(tx, ent);
        await tx.query(`select public.soumettre_mon_dossier()`);
      });
      await comme(db, s.admin, (tx) => tx.query(`select public.statuer_dossier($1, 'valide')`, [ent]));
      const statut = () => valeur(db, `select dossier_statut from public.entreprises where id = $1`, [ent]);
      // Le logo ne relance rien ; une nouvelle autorisation, si.
      await comme(db, g, (tx) => tx.query(`select public.enregistrer_piece_dossier('logo', $1)`, [`${ent}/logo.png`]));
      if ((await statut()) !== 'valide') throw new Error('le logo a relancé la vérification');
      await comme(db, g, (tx) => tx.query(`select public.enregistrer_piece_dossier('autorisation', $1, $2)`, [`${ent}/autorisation-yde3.jpg`, s.yde3]));
      if ((await statut()) !== 'soumis') throw new Error('autorisation remplacée sans nouvelle vérification');
    },
  },
  {
    titre: 'Sans les Mairies : le gérant trace, renomme et supprime sa zone ; elle lui est affectée ; ses abonnés y sont rangés d’office',
    async jouer(db, s) {
      if (!(await avec0027(db))) return;
      await mairiesFermees(db, async () => {
        await db.query(`insert into public.entreprise_communes (entreprise_id, commune_id) values ($1, $2) on conflict do nothing`, [s.entA, s.yde3]);
        const z = await comme(db, s.gerantA, (tx) =>
          valeur(tx, `insert into public.zones (nom, commune_id, contour, entreprise_id) values ('Ma zone', $1, $2, $3) returning id`,
            [s.yde3, JSON.stringify(CONTOUR_Z2), s.entA]));
        try {
          if (!(await valeur(db, `select exists (select 1 from public.zone_affectations where zone_id = $1 and entreprise_id = $2)`, [z, s.entA]))) {
            throw new Error('la zone tracée n’est pas affectée à son précollecteur');
          }
          await comme(db, s.gerantA, (tx) => tx.query(`update public.zones set nom = 'Ma zone (Est)' where id = $1`, [z]));
          if ((await valeur(db, `select nom from public.zones where id = $1`, [z])) !== 'Ma zone (Est)') throw new Error('le gérant ne renomme pas sa zone');
          // Une fiche avec sa seule position : rangée dans la zone de son précollecteur.
          const zoneFiche = await essaiAnnule(db, s.gerantA, async (tx) =>
            valeur(tx,
              `insert into public.clients (entreprise_id, nom, telephone, plan_id, lat, lng) values ($1, 'Foyer Est', '677000882', $2, 3.85, 11.54) returning zone_id`,
              [s.entA, s.plan]));
          if (zoneFiche !== z) throw new Error(`fiche rangée dans ${zoneFiche}, attendu ${z}`);
          // Une commune où il n'exerce pas : refusée.
          if (await accepte(db, s.gerantA, `update public.zones set commune_id = $2 where id = $1`, [z, s.dla1])) {
            throw new Error('zone acceptée dans une commune hors de ses communes d’activité');
          }
          await comme(db, s.gerantA, (tx) => tx.query(`delete from public.zones where id = $1`, [z]));
          if (await valeur(db, `select exists (select 1 from public.zones where id = $1)`, [z])) throw new Error('le gérant ne supprime pas sa zone');
        } finally {
          await db.query(`delete from public.zones where id = $1`, [z]);
        }
      });
    },
  },
  {
    titre: 'Migration 0029 rejouée : contrôle « OK » sur les lignes 1 à 3, deux fois',
    async jouer(db) {
      const sql = migration('20261127000029');
      if (!sql) return;
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 3 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
    },
  },
  {
    titre: 'Accompagnement : le gérant demande de l’aide pour l’autorisation de sa commune ; doublon et commune étrangère refusés ; l’équipe le contacte avec un message qu’il lit ; la pièce déposée clôt la demande ; il retire une autre demande',
    async jouer(db, s) {
      if (!(await avec0029(db))) return;
      await db.query(`insert into public.entreprise_communes (entreprise_id, commune_id) values ($1, $2) on conflict do nothing`, [s.entA, s.yde3]);
      const avant = (await db.query(
        `select e.dossier_statut, ec.autorisation_path from public.entreprises e join public.entreprise_communes ec on ec.entreprise_id = e.id
          where e.id = $1 and ec.commune_id = $2`, [s.entA, s.yde3])).rows[0];
      await db.query(`update public.entreprise_communes set autorisation_path = null where entreprise_id = $1 and commune_id = $2`, [s.entA, s.yde3]);
      const ids = [];
      try {
        const id = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.demander_accompagnement('autorisation', $1, 'Où la demander ?')`, [s.yde3]));
        ids.push(id);
        if (await accepte(db, s.gerantA, `select public.demander_accompagnement('autorisation', $1, null)`, [s.yde3])) throw new Error('doublon accepté');
        if (await accepte(db, s.gerantA, `select public.demander_accompagnement('autorisation', $1, null)`, [s.dla1])) throw new Error('commune hors de ses communes d’activité acceptée');
        await comme(db, s.admin, (tx) => tx.query(`select public.suivre_accompagnement($1, 'contacte', 'Rendez-vous mardi à 10 h')`, [id]));
        const lu = await comme(db, s.gerantA, (tx) => valeur(tx, `select statut || '|' || message_equipe from public.accompagnements where id = $1`, [id]));
        if (lu !== 'contacte|Rendez-vous mardi à 10 h') throw new Error(`lu par le gérant : ${lu}`);
        const chemin = `${s.entA}/autorisation-accompagnee.jpg`;
        await comme(db, s.gerantA, async (tx) => {
          await tx.query(`insert into storage.objects (bucket_id, name) values ('dossiers', $1) on conflict do nothing`, [chemin]);
          await tx.query(`select public.enregistrer_piece_dossier('autorisation', $1, $2)`, [chemin, s.yde3]);
        });
        if ((await valeur(db, `select statut from public.accompagnements where id = $1`, [id])) !== 'obtenue') throw new Error('la pièce déposée n’a pas clos la demande');
        const niu = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.demander_accompagnement('niu', null, null)`));
        ids.push(niu);
        await comme(db, s.gerantA, (tx) => tx.query(`select public.retirer_accompagnement($1)`, [niu]));
        if ((await valeur(db, `select statut from public.accompagnements where id = $1`, [niu])) !== 'close') throw new Error('demande non retirée');
      } finally {
        await db.query(`delete from public.accompagnements where id = any($1::uuid[])`, [ids]);
        await db.query(`update public.entreprise_communes set autorisation_path = $3 where entreprise_id = $1 and commune_id = $2`, [s.entA, s.yde3, avant?.autorisation_path ?? null]);
        if (avant) await db.query(`update public.entreprises set dossier_statut = $2 where id = $1`, [s.entA, avant.dossier_statut]);
      }
    },
  },
  // ---- Reversements et remboursements (migration 0030) ----
  {
    titre: 'Part du précollecteur : imputé moins la commission au prorata ; trop-perçu exclu',
    async jouer(db) {
      if (!(await avec0030(db))) return;
      const r = (await db.query(`select public.part_precollecteur(3500, 350, 0) a, public.part_precollecteur(3500, 350, 1000) b,
        public.part_precollecteur(3500, 350, 3500) c, public.part_precollecteur(0, 0, 0) d, public.part_precollecteur(1000, 0, null) e`)).rows[0];
      if (JSON.stringify(r) !== JSON.stringify({ a: 3150, b: 2250, c: 0, d: 0, e: 1000 })) throw new Error(JSON.stringify(r));
    },
  },
  {
    titre: 'Reversement : le gérant déclare son numéro, l’équipe le vérifie ; les paiements de plus de 24 h partent une fois ; un échec les libère pour le suivant',
    async jouer(db, s) {
      if (!(await avec0030(db))) return;
      try {
        const st = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.declarer_compte_reversement('cm.orange', '00237 6 99 00 11 22', '  Gérant A  ')`));
        if (st !== 'a_verifier') throw new Error(`déclaration : ${st}`);
        const compte = (await comme(db, s.gerantA, (tx) => tx.query(`select canal, telephone, titulaire, statut from public.comptes_reversement where entreprise_id = $1`, [s.entA]))).rows[0];
        if (compte?.telephone !== '+237699001122' || compte.titulaire !== 'Gérant A' || compte.canal !== 'cm.orange') throw new Error(`compte : ${JSON.stringify(compte)}`);
        await comme(db, s.admin, (tx) => tx.query(`select public.statuer_compte_reversement($1, 'valide', '+237699001122')`, [s.entA]));
        // Même déclaration : le numéro reste vérifié.
        const encore = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.declarer_compte_reversement('cm.orange', '699001122', 'Gérant A')`));
        if (encore !== 'valide') throw new Error(`redéclaration identique : ${encore}`);

        const refs = [];
        for (const [i, heures] of [[1, 48], [2, 30], [3, 1]]) {
          const { client, facture } = await comme(db, s.gerantA, (tx) => factureNeuveA(tx, s, `Foyer reversement ${i}`));
          await comme(db, 'service', (tx) => paiementConfirme(tx, { reference: `REV-A-${i}`, entreprise: s.entA, client, facture, heures }));
          refs.push(`REV-A-${i}`);
        }
        const avant = (await comme(db, s.gerantA, (tx) => tx.query(`select * from public.soldes_reversement()`))).rows;
        if (avant.length !== 1 || avant[0].entreprise_id !== s.entA || Number(avant[0].disponible_fcfa) !== 6300 || avant[0].compte_statut !== 'valide') {
          throw new Error(`solde avant : ${JSON.stringify(avant)}`);
        }

        const rattaches = async (id) => (await db.query(
          `select reference from public.paiements_en_ligne where reversement_id = $1 order by reference`, [id])).rows.map((x) => x.reference);
        const id1 = await comme(db, 'service', (tx) => valeur(tx, `select public.preparer_reversement($1, 'notchpay')`, [s.entA]));
        const v1 = (await db.query(`select reference, montant_fcfa, telephone, canal, statut from public.virements where id = $1`, [id1])).rows[0];
        if (v1.montant_fcfa !== 6300 || v1.telephone !== '+237699001122' || v1.statut !== 'prepare') throw new Error(`virement : ${JSON.stringify(v1)}`);
        if ((await rattaches(id1)).join() !== 'REV-A-1,REV-A-2') throw new Error(`paiements rattachés : ${await rattaches(id1)}`);
        if (await accepte(db, 'service', `select public.preparer_reversement($1, 'notchpay')`, [s.entA])) throw new Error('second reversement en cours accepté');

        // Échec chez Notch Pay : les paiements sont libérés…
        await comme(db, 'service', async (tx) => {
          await tx.query(`select public.maj_virement($1, 'envoye', 'trf.banc.1')`, [v1.reference]);
          await tx.query(`select public.maj_virement($1, 'echoue', null, 'Numéro injoignable')`, [v1.reference]);
        });
        if ((await rattaches(id1)).length) throw new Error('paiements restés attachés au reversement échoué');
        // … et partent avec le suivant, qui réussit.
        const id2 = await comme(db, 'service', (tx) => valeur(tx, `select public.preparer_reversement($1, 'notchpay')`, [s.entA]));
        const ref2 = await valeur(db, `select reference from public.virements where id = $1`, [id2]);
        await comme(db, 'service', async (tx) => {
          await tx.query(`select public.maj_virement($1, 'envoye', 'trf.banc.2')`, [ref2]);
          await tx.query(`select public.maj_virement($1, 'envoye', 'trf.autre')`, [ref2]); // rejouée : rien ne change
          await tx.query(`select public.maj_virement($1, 'reussi')`, [ref2]);
        });
        const v2 = (await db.query(`select statut, fournisseur_reference, montant_fcfa from public.virements where id = $1`, [id2])).rows[0];
        if (v2.statut !== 'reussi' || v2.fournisseur_reference !== 'trf.banc.2' || v2.montant_fcfa !== 6300) throw new Error(`second virement : ${JSON.stringify(v2)}`);
        if (await accepte(db, 'service', `select public.maj_virement($1, 'echoue')`, [ref2])) throw new Error('reversement réussi remis en échec');
        if ((await comme(db, 'service', (tx) => valeur(tx, `select public.preparer_reversement($1, 'manuel')`, [s.entA]))) !== null) {
          throw new Error('paiements déjà reversés repartis');
        }
        const apres = (await comme(db, s.gerantA, (tx) => tx.query(`select * from public.soldes_reversement()`))).rows[0];
        if (Number(apres.reverse_fcfa) !== 6300 || Number(apres.disponible_fcfa) !== 0 || Number(apres.en_cours_fcfa) !== 0 || !apres.dernier_reversement_at) {
          throw new Error(`solde après : ${JSON.stringify(apres)}`);
        }
        const vus = await comme(db, s.gerantA, (tx) => valeur(tx, `select count(*)::int from public.virements where entreprise_id = $1`, [s.entA]));
        if (vus !== 2) throw new Error(`le gérant voit ${vus} virement(s)`);
        // Un nouveau numéro repasse « à vérifier » et efface le bénéficiaire connu du fournisseur.
        await db.query(`update public.comptes_reversement set beneficiaire_fournisseur = 'rcp.banc' where entreprise_id = $1`, [s.entA]);
        await comme(db, s.gerantA, (tx) => tx.query(`select public.declarer_compte_reversement('cm.mtn', '677445566', 'Gérant A')`));
        const nouveau = (await db.query(`select statut, beneficiaire_fournisseur from public.comptes_reversement where entreprise_id = $1`, [s.entA])).rows[0];
        if (nouveau.statut !== 'a_verifier' || nouveau.beneficiaire_fournisseur !== null) throw new Error(`nouveau numéro : ${JSON.stringify(nouveau)}`);
      } finally {
        await db.query(`delete from public.paiements_en_ligne where reference like 'REV-A-%'`);
        await db.query(`delete from public.virements where entreprise_id = $1`, [s.entA]);
        await db.query(`delete from public.comptes_reversement where entreprise_id = $1`, [s.entA]);
      }
    },
  },
  {
    titre: 'Plafond d’un virement (500 000 FCFA chez Notch Pay) : les plus anciens partent d’abord, le reste attend le suivant ; un paiement seul au-delà est signalé',
    async jouer(db, s) {
      if (!(await avec0030(db))) return;
      const avant = await valeur(db, `select valeur::text from public.parametres_plateforme where cle = 'reversement_plafond_fcfa'`);
      try {
        await db.query(`update public.parametres_plateforme set valeur = '7000' where cle = 'reversement_plafond_fcfa'`);
        await comme(db, 'service', (tx) => compteValide(tx, s.entA));
        for (const [i, heures] of [[1, 72], [2, 60], [3, 48]]) {
          const { client, facture } = await comme(db, s.gerantA, (tx) => factureNeuveA(tx, s, `Foyer plafond ${i}`));
          await comme(db, 'service', (tx) => paiementConfirme(tx, { reference: `PLAF-A-${i}`, entreprise: s.entA, client, facture, heures }));
        }
        // 3 × 3 150 FCFA dus ; plafond 7 000 : les deux plus anciens partent (6 300), le troisième attend.
        const id1 = await comme(db, 'service', (tx) => valeur(tx, `select public.preparer_reversement($1, 'notchpay')`, [s.entA]));
        const v1 = (await db.query(`select reference, montant_fcfa from public.virements where id = $1`, [id1])).rows[0];
        const partis = (await db.query(`select reference from public.paiements_en_ligne where reversement_id = $1 order by reference`, [id1])).rows.map((x) => x.reference);
        if (v1.montant_fcfa !== 6300 || partis.join() !== 'PLAF-A-1,PLAF-A-2') throw new Error(`premier virement : ${v1.montant_fcfa} FCFA, ${partis}`);
        await comme(db, 'service', (tx) => tx.query(`select public.maj_virement($1, 'reussi', 'trf.plafond.1')`, [v1.reference]));
        const id2 = await comme(db, 'service', (tx) => valeur(tx, `select public.preparer_reversement($1, 'notchpay')`, [s.entA]));
        const v2 = (await db.query(`select reference, montant_fcfa from public.virements where id = $1`, [id2])).rows[0];
        if (v2?.montant_fcfa !== 3150) throw new Error(`le reste n'est pas parti avec le suivant : ${JSON.stringify(v2)}`);
        await comme(db, 'service', (tx) => tx.query(`select public.maj_virement($1, 'reussi', 'trf.plafond.2')`, [v2.reference]));
        // Un paiement seul au-delà du plafond : refus explicite, pas un silence qui le bloquerait pour toujours.
        await db.query(`update public.parametres_plateforme set valeur = '3000' where cle = 'reversement_plafond_fcfa'`);
        const { client, facture } = await comme(db, s.gerantA, (tx) => factureNeuveA(tx, s, 'Foyer plafond 4'));
        await comme(db, 'service', (tx) => paiementConfirme(tx, { reference: 'PLAF-A-4', entreprise: s.entA, client, facture, heures: 48 }));
        const refus = await comme(db, 'service', (tx) => tx.query(`select public.preparer_reversement($1, 'notchpay')`, [s.entA])).then(() => null, (e) => e.message);
        if (!/plafond/.test(refus ?? '')) throw new Error(`paiement au-delà du plafond : ${refus ?? 'accepté ou ignoré en silence'}`);
      } finally {
        await db.query(`update public.parametres_plateforme set valeur = $1::jsonb where cle = 'reversement_plafond_fcfa'`, [avant ?? '500000']);
        await db.query(`delete from public.paiements_en_ligne where reference like 'PLAF-A-%'`);
        await db.query(`delete from public.virements where entreprise_id = $1`, [s.entA]);
        await db.query(`delete from public.comptes_reversement where entreprise_id = $1`, [s.entA]);
      }
    },
  },
  {
    titre: 'Remboursement d’un trop-perçu : vers le numéro qui a payé, une fois ; virement manuel noté avec sa référence',
    async jouer(db, s) {
      if (!(await avec0030(db))) return;
      const { client, facture } = await comme(db, s.gerantA, (tx) => factureNeuveA(tx, s, 'Foyer remboursé'));
      try {
        const p = await comme(db, 'service', (tx) =>
          paiementConfirme(tx, { reference: 'RMB-A-1', entreprise: s.entA, client, facture, aRembourser: 1000 }));
        const id = await comme(db, 'service', (tx) => valeur(tx, `select public.preparer_remboursement($1, 'notchpay')`, [p]));
        const v = (await db.query(`select reference, objet, montant_fcfa, telephone, titulaire, entreprise_id from public.virements where id = $1`, [id])).rows[0];
        if (v.objet !== 'remboursement' || v.montant_fcfa !== 1000 || v.telephone !== '+237677000555' || v.titulaire !== 'Foyer remboursé' || v.entreprise_id !== s.entA) {
          throw new Error(`remboursement : ${JSON.stringify(v)}`);
        }
        if (await accepte(db, 'service', `select public.preparer_remboursement($1, 'manuel')`, [p])) throw new Error('second remboursement accepté');
        const avant = await comme(db, s.gerantA, (tx) => valeur(tx, `select a_rembourser_fcfa from public.soldes_reversement() where entreprise_id = $1`, [s.entA]));
        // Échoué : un nouvel essai est permis ; fait hors de l'application : référence exigée.
        await comme(db, 'service', (tx) => tx.query(`select public.maj_virement($1, 'echoue', null, 'Refusé par l''opérateur')`, [v.reference]));
        const id2 = await comme(db, 'service', (tx) => valeur(tx, `select public.preparer_remboursement($1, 'manuel')`, [p]));
        const ref2 = await valeur(db, `select reference from public.virements where id = $1`, [id2]);
        if (await accepte(db, 'service', `select public.maj_virement($1, 'reussi')`, [ref2])) throw new Error('virement manuel sans référence accepté');
        await comme(db, 'service', (tx) => tx.query(`select public.maj_virement($1, 'reussi', 'OM-MANUEL-42', null, $2)`, [ref2, s.admin]));
        const fin = (await db.query(`select statut, fournisseur_reference, termine_par from public.virements where id = $1`, [id2])).rows[0];
        if (fin.statut !== 'reussi' || fin.fournisseur_reference !== 'OM-MANUEL-42' || fin.termine_par !== s.admin) throw new Error(`manuel : ${JSON.stringify(fin)}`);
        const apres = await comme(db, s.gerantA, (tx) => valeur(tx, `select a_rembourser_fcfa from public.soldes_reversement() where entreprise_id = $1`, [s.entA]));
        if (Number(avant) - Number(apres) !== 1000) throw new Error(`à rembourser : ${avant} → ${apres}`);
      } finally {
        await db.query(`delete from public.paiements_en_ligne where reference = 'RMB-A-1'`);
      }
    },
  },
  // ---- Passages protégés (migration 0031) ----
  {
    titre: 'Migration 0031 rejouée : contrôle « OK » sur les lignes 1 à 3, deux fois',
    async jouer(db) {
      const sql = migration('20261129000031');
      if (!sql) return;
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 3 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
    },
  },
  {
    titre: 'Passages après 0031 : la planification les crée « prévus », une tournée sans passage fait se retire, le pointage de terrain marche, et la tournée pointée ne se supprime plus',
    async jouer(db, s) {
      if (!(await valeur(db, `select to_regprocedure('public.garde_passages()') is not null`))) return;
      const ids = {};
      try {
        await comme(db, s.gerantA, async (tx) => {
          for (const cle of ['vide', 'pointee']) {
            ids[cle] = await valeur(tx, `insert into public.tournees_precollecte (entreprise_id, date) values ($1, current_date) returning id`, [s.entA]);
            await tx.query(`insert into public.tournee_equipe (tournee_id, employe_id, entreprise_id) values ($1, $2, $3)`, [ids[cle], s.employeA, s.entA]);
            ids[`co_${cle}`] = await valeur(tx,
              `insert into public.collectes (entreprise_id, tournee_id, client_id, date_prevue) values ($1, $2, $3, current_date) returning id`,
              [s.entA, ids[cle], s.clientA]);
          }
          // Planification abandonnée : tournée et passages « prévus » partent ensemble.
          await tx.query(`delete from public.tournees_precollecte where id = $1`, [ids.vide]);
        });
        await comme(db, s.employe, (tx) => tx.query(`select public.pointer_passage($1, 'realisee', null, now())`, [ids.co_pointee]));
        const statut = await valeur(db, `select statut from public.collectes where id = $1`, [ids.co_pointee]);
        if (statut !== 'realisee') throw new Error(`pointage de terrain : ${statut}`);
        if (await accepte(db, s.gerantA, `delete from public.tournees_precollecte where id = $1`, [ids.pointee])) {
          throw new Error('tournée pointée supprimée');
        }
        if (await accepte(db, s.gerantA, `update public.collectes set realisee_at = now() - interval '9 days' where id = $1`, [ids.co_pointee])) {
          throw new Error('passage pointé antidaté');
        }
      } finally {
        await db.query(`delete from public.tournees_precollecte where id = any($1::uuid[])`, [[ids.vide, ids.pointee].filter(Boolean)]);
      }
    },
  },
  // ---- Compte de la semaine (migration 0034) ----
  {
    titre: 'Migration 0034 rejouée : contrôle « OK » sur les lignes 1 et 2, deux fois',
    async jouer(db) {
      const sql = migration('20261130000034');
      if (!sql) return;
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 2 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
    },
  },
  {
    titre: 'Compte de la semaine (0034) : l’agent compte aussi le passage fait par une autre équipe ; du lundi 00 h au dimanche 23 h 59 à Yaoundé ; la tournée affichée se met à part ; la semaine commence un lundi',
    async jouer(db, s) {
      if (!(await avec0034(db))) return;
      const constat = await essaiAnnule(db, 'service', async (tx) => {
        const compter = async (qui, sauf = null) => {
          await devenir(tx, qui);
          const n = await valeur(tx, `select coalesce(sum(faits), 0)::int from public.passages_faits_semaine(array[$1]::uuid[], ${LUNDI_DOUALA}, $2)`, [s.clientA, sauf]);
          await devenir(tx, 'service');
          return n;
        };
        const avant = { agent: await compter(s.employe), gerant: await compter(s.gerantA), admin: await compter(s.admin) };
        // Chaque passage dans sa propre tournée, sans l'agent dans l'équipe.
        const passage = async (quand, statut = 'realisee') => {
          const t = await valeur(tx, `insert into public.tournees_precollecte (entreprise_id, date) values ($1, current_date) returning id`, [s.entA]);
          await tx.query(`insert into public.collectes (entreprise_id, tournee_id, client_id, date_prevue, statut, motif, realisee_at)
                          values ($1, $2, $3, current_date, $4, case when $4 = 'non_realisee' then 'Client absent' end, ${quand})`,
            [s.entA, t, s.clientA, statut]);
          return t;
        };
        const lundi0h = `((${LUNDI_DOUALA})::timestamp at time zone 'Africa/Douala')`;
        const premiere = await passage(lundi0h); // lundi 00 h 00
        await passage(`${lundi0h} + interval '7 days' - interval '1 second'`); // dimanche 23 h 59 min 59 s
        await passage(`${lundi0h} - interval '1 second'`); // dimanche d'avant : hors semaine
        await passage(`${lundi0h} + interval '7 days'`); // lundi suivant : hors semaine
        await passage('now()', 'non_realisee'); // pas fait : ne compte pas
        // Faux lundi : refusé (point de sauvegarde, pour garder la transaction).
        await devenir(tx, s.gerantA);
        await tx.exec('savepoint faux_lundi');
        let mardi = 'accepté';
        try {
          await tx.query(`select * from public.passages_faits_semaine(array[$1]::uuid[], ${LUNDI_DOUALA} + 1)`, [s.clientA]);
        } catch (e) {
          mardi = e.message;
        }
        await tx.exec('rollback to savepoint faux_lundi');
        await devenir(tx, 'service');
        return {
          agent: (await compter(s.employe)) - avant.agent,
          gerant: (await compter(s.gerantA)) - avant.gerant,
          admin: (await compter(s.admin)) - avant.admin,
          sauf: (await compter(s.gerantA, premiere)) - avant.gerant,
          mardi,
        };
      });
      const attendu = { agent: 2, gerant: 2, admin: 2, sauf: 1, mardi: 'La semaine commence un lundi' };
      if (JSON.stringify(constat) !== JSON.stringify(attendu)) throw new Error(`compte de la semaine : ${JSON.stringify(constat)}`);
    },
  },
  // ---- Planification sur la carte (migration 0032) ----
  {
    titre: 'Migration 0032 rejouée : contrôle « OK » sur les lignes 1 à 3, deux fois',
    async jouer(db) {
      const sql = migration('20261130000032');
      if (!sql) return;
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 3 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
    },
  },
  {
    titre: 'Planifier sur la carte : clients actifs choisis (suspendu écarté), quartiers et secteur gardés, équipe vue par l’employé ; zone, tous, équipage du tricycle ; l’ancienne planification marche encore',
    async jouer(db, s) {
      if (!(await valeur(db, `select to_regprocedure('public.planifier_tournee(uuid, date, text, uuid, uuid[], text[], jsonb, uuid, uuid[], text)') is not null`))) return;
      const ids = [];
      let c1;
      let c2;
      try {
        c1 = await comme(db, s.gerantA, (tx) => valeur(tx,
          `insert into public.clients (entreprise_id, nom, telephone, plan_id, quartier, lat, lng) values ($1, 'Foyer Nsam', '677000321', $2, 'Nsam', 3.85, 11.50) returning id`, [s.entA, s.plan]));
        c2 = await valeur(db,
          `insert into public.clients (entreprise_id, nom, telephone, plan_id, quartier, statut) values ($1, 'Foyer suspendu', '677000322', $2, 'Nsam', 'suspendu') returning id`, [s.entA, s.plan]);
        const passages = async (t) => (await db.query(`select client_id from public.collectes where tournee_id = $1 and statut = 'prevue' order by client_id`, [t])).rows.map((r) => r.client_id);
        const equipe = async (t) => (await db.query(`select employe_id from public.tournee_equipe where tournee_id = $1`, [t])).rows.map((r) => r.employe_id);
        const attendu = (liste) => [...liste].sort();

        // 1. Choix sur la carte.
        const t1 = await comme(db, s.gerantA, (tx) => valeur(tx,
          `select public.planifier_tournee($1, current_date + 1, 'choix', null, $2::uuid[], $3::text[], $4::jsonb, null, $5::uuid[], '  Marché le matin  ')`,
          [s.entA, [s.clientA, c1, c2, c1], [' Nsam ', 'Nsam', '', 'Mimboman'], JSON.stringify(CONTOUR_Z), [s.employeA]]));
        ids.push(t1);
        if (JSON.stringify(await passages(t1)) !== JSON.stringify(attendu([s.clientA, c1]))) throw new Error(`choix : ${await passages(t1)}`);
        const t1l = (await db.query(`select perimetre, quartiers, contour, zone_id, employe_id, notes, date = current_date + 1 as date_ok from public.tournees_precollecte where id = $1`, [t1])).rows[0];
        if (t1l.perimetre !== 'choix' || JSON.stringify(t1l.quartiers) !== '["Nsam","Mimboman"]' || t1l.contour?.type !== 'Polygon'
            || t1l.zone_id !== null || t1l.employe_id !== s.employeA || t1l.notes !== 'Marché le matin' || !t1l.date_ok) {
          throw new Error(`tournée choisie : ${JSON.stringify(t1l)}`);
        }
        if (JSON.stringify(await equipe(t1)) !== JSON.stringify([s.employeA])) throw new Error('équipe du choix');
        // L'employé de l'équipe la voit, avec ses deux passages.
        const vue = await comme(db, s.employe, async (tx) => ({
          t: await valeur(tx, `select count(*)::int from public.tournees_precollecte where id = $1`, [t1]),
          p: await valeur(tx, `select count(*)::int from public.collectes where tournee_id = $1`, [t1]),
        }));
        if (vue.t !== 1 || vue.p !== 2) throw new Error(`vue de l'employé : ${JSON.stringify(vue)}`);

        // 2. Une zone : ses clients actifs, et eux seuls.
        const t2 = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.planifier_tournee($1, current_date, 'zone', $2)`, [s.entA, s.zone]));
        ids.push(t2);
        const dansZone = (await db.query(`select id from public.clients where entreprise_id = $1 and zone_id = $2 and statut = 'actif'`, [s.entA, s.zone])).rows.map((r) => r.id);
        if (JSON.stringify(await passages(t2)) !== JSON.stringify(attendu(dansZone))) throw new Error('zone');
        const t2l = (await db.query(`select perimetre, zone_id from public.tournees_precollecte where id = $1`, [t2])).rows[0];
        if (t2l.perimetre !== 'zone' || t2l.zone_id !== s.zone) throw new Error(`tournée de zone : ${JSON.stringify(t2l)}`);

        // 3. Tous, sans équipe cochée : l'équipage du tricycle.
        await db.query(`insert into public.tricycle_employes (tricycle_id, employe_id) values ($1, $2) on conflict do nothing`, [s.tricycleA, s.employeA]);
        const t3 = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.planifier_tournee($1, current_date, p_tricycle => $2)`, [s.entA, s.tricycleA]));
        ids.push(t3);
        const actifs = (await db.query(`select id from public.clients where entreprise_id = $1 and statut = 'actif'`, [s.entA])).rows.map((r) => r.id);
        if (JSON.stringify(await passages(t3)) !== JSON.stringify(attendu(actifs))) throw new Error('tous');
        if (JSON.stringify(await equipe(t3)) !== JSON.stringify([s.employeA])) throw new Error('équipage du tricycle');

        // 4. Refus clairs : aucun client, aucun client actif, secteur illisible ; rien n'est créé.
        const avant = await valeur(db, `select count(*)::int from public.tournees_precollecte where entreprise_id = $1`, [s.entA]);
        for (const [clients, contour] of [[[], null], [[c2], null], [[c1], JSON.stringify({ type: 'Polygon', coordinates: [[[11.5, 3.85]]] })]]) {
          if (await accepte(db, s.gerantA, `select public.planifier_tournee($1, current_date, 'choix', null, $2::uuid[], null, $3::jsonb)`, [s.entA, clients, contour])) {
            throw new Error(`choix accepté : ${JSON.stringify(clients)}`);
          }
        }
        if ((await valeur(db, `select count(*)::int from public.tournees_precollecte where entreprise_id = $1`, [s.entA])) !== avant) throw new Error('tournée laissée par un refus');

        // 5. L'application d'avant (écritures directes) marche encore entre la migration et le déploiement.
        const t5 = await comme(db, s.gerantA, (tx) => valeur(tx, `insert into public.tournees_precollecte (entreprise_id, date, zone_id) values ($1, current_date, $2) returning id`, [s.entA, s.zone]));
        ids.push(t5);
        await comme(db, s.gerantA, (tx) => tx.query(`insert into public.collectes (entreprise_id, tournee_id, client_id, date_prevue) values ($1, $2, $3, current_date)`, [s.entA, t5, s.clientA]));
      } finally {
        await db.query(`delete from public.tournees_precollecte where id = any($1::uuid[])`, [ids.filter(Boolean)]);
        await db.query(`delete from public.tricycle_employes where tricycle_id = $1 and employe_id = $2`, [s.tricycleA, s.employeA]);
        await db.query(`delete from public.clients where id = any($1::uuid[])`, [[c1, c2].filter(Boolean)]);
      }
    },
  },
  {
    // Après les migrations rejouées plus haut (0028 remet le dossier sans CNI).
    titre: 'Migration 0033 rejouée : contrôle « OK » sur les lignes 1 à 4, deux fois ; les photos enregistrées restent',
    async jouer(db) {
      const sql = migration('20261130000033');
      if (!sql) return;
      const avant = await valeur(db, `select count(*)::int from public.pieces_identite`);
      for (let passage = 0; passage < 2; passage++) {
        const controle = (await db.exec(sql)).at(-1).rows;
        const ko = controle.filter((r, i) => i < 4 && r.resultat !== 'OK');
        if (ko.length) throw new Error(JSON.stringify(ko));
      }
      const apres = await valeur(db, `select count(*)::int from public.pieces_identite`);
      if (apres !== avant) throw new Error(`photos enregistrées : ${avant} → ${apres}`);
    },
  },
  {
    titre: 'CNI du responsable : le recto et le verso complètent le dossier ; le gérant et l’administrateur les voient ; la remplacer sur un dossier validé le renvoie en vérification, et l’ancienne photo part à l’effacement',
    async jouer(db, s) {
      if (!(await avec0033(db))) return;
      const g = await creerCompte(db, `responsable.${Date.now()}@test.cm`, 'precollecteur');
      const ent = await comme(db, g, (tx) => valeur(tx,
        `select public.inscrire_mon_entreprise('Propreté Identifiée', '690112266', 'Nsam, carrefour', 'M012345678904D', null, $1::uuid[], array['Nsam'], true)`, [[s.yde3]]));
      await comme(db, g, async (tx) => {
        await tx.query(`insert into storage.objects (bucket_id, name) values ('dossiers', $1), ('dossiers', $2)`, [`${ent}/permis.pdf`, `${ent}/autorisation-yde3.jpg`]);
        await tx.query(`select public.enregistrer_piece_dossier('permis', $1)`, [`${ent}/permis.pdf`]);
        await tx.query(`select public.enregistrer_piece_dossier('autorisation', $1, $2)`, [`${ent}/autorisation-yde3.jpg`, s.yde3]);
      });
      const manque = () => comme(db, g, (tx) => valeur(tx, `select public.pieces_manquantes($1)`, [ent]));
      if ((await manque()).join() !== 'la CNI du responsable (recto et verso)') throw new Error(`pièces manquantes : ${(await manque()).join()}`);
      const [recto, verso] = await comme(db, g, (tx) => cniDeposee(tx, ent));
      if ((await manque()).length) throw new Error(`toujours incomplet : ${(await manque()).join()}`);
      for (const qui of [g, s.admin]) {
        const fichiers = await comme(db, qui, (tx) => valeur(tx, `select count(*)::int from storage.objects where bucket_id = 'identites' and name like $1`, [`${ent}/%`]));
        const lignes = await comme(db, qui, (tx) => valeur(tx, `select count(*)::int from public.pieces_identite where entreprise_id = $1 and employe_id is null`, [ent]));
        if (fichiers !== 2 || lignes !== 2) throw new Error(`${qui === g ? 'gérant' : 'administrateur'} : ${fichiers} fichier(s), ${lignes} ligne(s)`);
      }
      await comme(db, g, (tx) => tx.query(`select public.soumettre_mon_dossier()`));
      await comme(db, s.admin, (tx) => tx.query(`select public.statuer_dossier($1, 'valide')`, [ent]));

      const nouveau = `${ent}/responsable/recto-${horodatage()}.jpg`;
      const ancien = await comme(db, g, async (tx) => {
        await tx.query(`insert into storage.objects (bucket_id, name) values ('identites', $1)`, [nouveau]);
        return valeur(tx, `select public.enregistrer_piece_identite(null, 'recto', $1)`, [nouveau]);
      });
      if (ancien !== recto) throw new Error(`ancienne photo rendue : ${ancien}`);
      if ((await valeur(db, `select dossier_statut from public.entreprises where id = $1`, [ent])) !== 'soumis') throw new Error('CNI remplacée sans nouvelle vérification');
      if (await accepte(db, g, `select public.enregistrer_piece_identite(null, 'recto', $1)`, [nouveau])) throw new Error('même photo enregistrée deux fois');

      // Le lendemain, l'ancienne photo (plus enregistrée) est proposée à l'effacement ; jamais une photo en service.
      await db.query(`update storage.objects set created_at = now() - interval '2 days' where bucket_id = 'identites' and name like $1`, [`${ent}/%`]);
      const liste = await comme(db, 'service', async (tx) => (await tx.query(`select chemin, motif from public.identites_a_effacer()`)).rows);
      if (!liste.some((r) => r.chemin === recto && r.motif === 'orpheline')) throw new Error('ancienne photo oubliée par l’effacement');
      if (liste.some((r) => r.chemin === nouveau || r.chemin === verso)) throw new Error('photo en service proposée à l’effacement');
    },
  },
  {
    titre: 'CNI du responsable facultative (interrupteur fermé, 0035) : dossier soumis et validé sans elle ; un premier dépôt garde la validation ; un remplacement renvoie en vérification ; rouvert, elle redevient exigée',
    async jouer(db, s) {
      if (!(await avec0035(db))) return;
      const statut = (ent) => valeur(db, `select dossier_statut from public.entreprises where id = $1`, [ent]);
      const inscrire = async (suffixe, niu) => {
        const g = await creerCompte(db, `cni.facultative.${suffixe}.${Date.now()}@test.cm`, 'precollecteur');
        const ent = await comme(db, g, (tx) => valeur(tx,
          `select public.inscrire_mon_entreprise($1, '690112277', 'Nsam, carrefour', $2, null, $3::uuid[], array['Nsam'], true)`,
          [`Propreté Facultative ${suffixe}`, niu, [s.yde3]]));
        await comme(db, g, async (tx) => {
          await tx.query(`insert into storage.objects (bucket_id, name) values ('dossiers', $1), ('dossiers', $2)`, [`${ent}/permis.pdf`, `${ent}/autorisation-yde3.jpg`]);
          await tx.query(`select public.enregistrer_piece_dossier('permis', $1)`, [`${ent}/permis.pdf`]);
          await tx.query(`select public.enregistrer_piece_dossier('autorisation', $1, $2)`, [`${ent}/autorisation-yde3.jpg`, s.yde3]);
        });
        return { g, ent };
      };
      const interrupteur = (v) => db.query(`update public.parametres_plateforme set valeur = $1::jsonb where cle = 'cni_responsable_obligatoire'`, [v]);
      const avant = await valeur(db, `select valeur::text from public.parametres_plateforme where cle = 'cni_responsable_obligatoire'`);
      try {
        await interrupteur('0');
        const { g, ent } = await inscrire('A', 'M012345678905E');
        const manque = await comme(db, g, (tx) => valeur(tx, `select public.pieces_manquantes($1)`, [ent]));
        if (manque.length) throw new Error(`pièces manquantes sans CNI : ${manque.join()}`);
        await comme(db, g, (tx) => tx.query(`select public.soumettre_mon_dossier()`));
        await comme(db, s.admin, (tx) => tx.query(`select public.statuer_dossier($1, 'valide')`, [ent]));
        if ((await statut(ent)) !== 'valide') throw new Error('dossier non validé sans CNI, interrupteur fermé');

        // Premier dépôt (recto puis verso) : la validation reste.
        const [recto] = await comme(db, g, (tx) => cniDeposee(tx, ent));
        if ((await statut(ent)) !== 'valide') throw new Error('premier dépôt de la CNI : validation retirée');
        // Remplacement : l'identité change, nouvelle vérification.
        const nouveau = `${ent}/responsable/recto-${horodatage()}.jpg`;
        const ancien = await comme(db, g, async (tx) => {
          await tx.query(`insert into storage.objects (bucket_id, name) values ('identites', $1)`, [nouveau]);
          return valeur(tx, `select public.enregistrer_piece_identite(null, 'recto', $1)`, [nouveau]);
        });
        if (ancien !== recto) throw new Error(`ancienne photo rendue : ${ancien}`);
        if ((await statut(ent)) !== 'soumis') throw new Error('CNI remplacée sans nouvelle vérification');

        // Interrupteur rouvert (lancement) : la CNI redevient exigée.
        await interrupteur('1');
        const b = await inscrire('B', 'M012345678906F');
        const manqueB = await comme(db, b.g, (tx) => valeur(tx, `select public.pieces_manquantes($1)`, [b.ent]));
        if (manqueB.join() !== 'la CNI du responsable (recto et verso)') throw new Error(`interrupteur ouvert : ${manqueB.join() || 'rien ne manque'}`);
        if (await accepte(db, b.g, `select public.soumettre_mon_dossier()`)) throw new Error('soumis sans CNI, interrupteur ouvert');
      } finally {
        await interrupteur(avant ?? '1');
      }
    },
  },
  {
    titre: 'CNI d’un employé : la case d’information est exigée ; au départ, effacement programmé dans 3 ans, annulé par la réactivation ; échue, la tâche quotidienne (clé service) l’efface',
    async jouer(db, s) {
      if (!(await avec0033(db))) return;
      const emp = await comme(db, s.gerantA, (tx) => valeur(tx, `insert into public.employes (entreprise_id, nom) values ($1, 'Agent CNI') returning id`, [s.entA]));
      const programmees = (borne) => valeur(db,
        `select count(*)::int from public.pieces_identite where employe_id = $1 and ${borne}`, [emp]);
      try {
        let message = '';
        await comme(db, s.gerantA, async (tx) => {
          const chemin = `${s.entA}/${emp}/recto-${horodatage()}.jpg`;
          await tx.query(`insert into storage.objects (bucket_id, name) values ('identites', $1)`, [chemin]);
          await tx.query(`select public.enregistrer_piece_identite($1, 'recto', $2, false)`, [emp, chemin]);
        }).catch((e) => { message = e.message; });
        if (!/texte d.information/.test(message)) throw new Error(`enregistrée sans la case d’information (${message || 'aucun refus'})`);

        const [recto, verso] = await comme(db, s.gerantA, (tx) => cniDeposee(tx, s.entA, emp));
        if ((await programmees('information_lue_at is not null and effacer_apres is null')) !== 2) throw new Error('photos de l’employé mal enregistrées');
        const vues = await comme(db, s.gerantA, (tx) => valeur(tx, `select count(*)::int from public.pieces_identite where employe_id = $1`, [emp]));
        if (vues !== 2) throw new Error(`le gérant voit ${vues} photo(s)`);

        await comme(db, s.gerantA, (tx) => tx.query(`update public.employes set actif = false where id = $1`, [emp]));
        if ((await programmees(`effacer_apres between now() + interval '35 months' and now() + interval '37 months'`)) !== 2) {
          throw new Error('départ : effacement non programmé à 3 ans');
        }
        // Employé parti : pas de nouvelle photo.
        if (await accepte(db, s.gerantA, `select public.enregistrer_piece_identite($1, 'verso', $2, true)`, [emp, verso])) throw new Error('photo enregistrée pour un employé parti');
        await comme(db, s.gerantA, (tx) => tx.query(`update public.employes set actif = true where id = $1`, [emp]));
        if ((await programmees('effacer_apres is null')) !== 2) throw new Error('réactivé : effacement toujours programmé');

        await comme(db, s.gerantA, (tx) => tx.query(`update public.employes set actif = false where id = $1`, [emp]));
        await db.query(`update public.pieces_identite set effacer_apres = now() - interval '1 minute' where employe_id = $1`, [emp]);
        const liste = await comme(db, 'service', async (tx) => (await tx.query(`select chemin, motif from public.identites_a_effacer()`)).rows);
        for (const c of [recto, verso]) {
          if (!liste.some((r) => r.chemin === c && r.motif === 'echue')) throw new Error(`photo échue oubliée : ${c}`);
        }
        // Comme le serveur : les fichiers par l'API de stockage, puis les lignes.
        await comme(db, 'service', async (tx) => {
          await tx.query(`delete from storage.objects where bucket_id = 'identites' and name = any($1::text[])`, [[recto, verso]]);
          await tx.query(`delete from public.pieces_identite where chemin = any($1::text[])`, [[recto, verso]]);
        });
        if ((await programmees('true')) !== 0) throw new Error('photos échues non effacées');
      } finally {
        await db.query(`delete from public.employes where id = $1`, [emp]);
      }
    },
  },
  {
    id: 'etiquettes-stock',
    titre: 'Stock d’étiquettes : lot central confié, étiquette posée à la création, remplacée, inscription au portail, compte de l’abonné rattaché',
    async jouer(db, s) {
      if (!(await avec0036(db))) return;
      await dossiersValides(db, [s.entA], async () => {
        // L'équipe émet un lot au stock central, puis le confie à A.
        const lot = await comme(db, s.admin, (tx) => valeur(tx, `select public.emettre_lot_etiquettes(30, null, 'Imprimeur, commande 1')`));
        const codes = (await db.query(`select code from public.etiquettes where lot_id = $1 order by code`, [lot])).rows.map((r) => r.code);
        if (codes.length !== 30 || new Set(codes).size !== 30) throw new Error(`lot de 30 : ${codes.length} codes distincts`);
        if (!codes.every((c) => /^MKT-[GHJKMNPQRTUVWXY][ACDEFGHJKMNPQRTUVWXY34679]{7}$/.test(c))) throw new Error('code hors format');
        if ((await comme(db, s.gerantA, (tx) => valeur(tx, `select count(*)::int from public.etiquettes where lot_id = $1`, [lot]))) !== 0) {
          throw new Error('le gérant voit le stock central');
        }
        await comme(db, s.admin, (tx) => tx.query(`select public.confier_lot_etiquettes($1, $2)`, [lot, s.entA]));
        const vus = await comme(db, s.gerantA, (tx) => valeur(tx, `select libres from public.etiquettes_lots_etat where id = $1`, [lot]));
        if (vus !== 30) throw new Error(`le gérant voit ${vus} étiquettes libres sur 30`);

        // Le gérant crée une fiche, puis y colle une étiquette du stock.
        const [x, y, z] = codes;
        const fiche = await comme(db, s.gerantA, async (tx) => {
          const id = await valeur(tx,
            `insert into public.clients (entreprise_id, nom, telephone, tarif_fcfa) values ($1, 'Foyer du stock', '677000910', 3000) returning id`, [s.entA]);
          if ((await valeur(tx, `select public.rattacher_etiquette($1, $2)`, [id, ` ${x.toLowerCase()} `])) !== x) throw new Error('code non rendu');
          return id;
        });
        if ((await valeur(db, `select code from public.clients where id = $1`, [fiche])) !== x) throw new Error('code de la fiche inchangé');

        // L'abonné rattache son compte avec le code de l'étiquette et son téléphone.
        const abonne = await creerCompte(db, `abonne.stock.${Date.now()}@test.cm`);
        if ((await comme(db, abonne, (tx) => valeur(tx, `select public.rattacher_mon_compte($1, '677000910')`, [x]))) !== fiche) {
          throw new Error('rattachement de l’abonné refusé');
        }

        // Étiquette perdue : une autre la remplace ; l'abonné reste rattaché.
        await comme(db, s.gerantA, (tx) => tx.query(`select public.rattacher_etiquette($1, $2)`, [fiche, y]));
        const apres = (await db.query(`select code, user_id from public.clients where id = $1`, [fiche])).rows[0];
        if (apres.code !== y || apres.user_id !== abonne) throw new Error('remplacement mal fait');
        if (!(await valeur(db, `select retiree_le is not null from public.etiquettes where code = $1`, [x]))) throw new Error('ancienne étiquette pas retirée');
        const etat = (await db.query(`select libres, posees, remplacees from public.etiquettes_lots_etat where id = $1`, [lot])).rows[0];
        if (etat.libres !== 28 || etat.posees !== 1 || etat.remplacees !== 1) throw new Error(`état du lot : ${JSON.stringify(etat)}`);

        // L'agent inscrit un foyer au portail : fiche sans tarif, zone déduite de la position.
        const portail = await comme(db, s.employe, (tx) =>
          valeur(tx, `select public.inscrire_foyer_portail($1, $2, 'Famille Portail', '+237 677 000 911', 'Nsam', 'Portail vert', 3.85, 11.5)`, [s.entA, z]));
        const f = (await db.query(`select code, tarif_fcfa, plan_id, zone_id, statut, telephone from public.clients where id = $1`, [portail])).rows[0];
        if (f.code !== z || f.tarif_fcfa !== null || f.plan_id !== null || f.statut !== 'actif') throw new Error(`fiche du portail : ${JSON.stringify(f)}`);
        if (f.zone_id !== s.zone) throw new Error('zone non déduite de la position');
        if ((await valeur(db, `select rattachee_par from public.etiquettes where code = $1`, [z])) !== s.employe) throw new Error('auteur de la pose non tracé');
        // L'agent lit la fiche qu'il vient de créer ; le gérant fixe ensuite le tarif.
        if ((await comme(db, s.employe, (tx) => valeur(tx, `select count(*)::int from public.clients where id = $1`, [portail]))) !== 1) {
          throw new Error('l’agent ne voit pas la fiche');
        }
        await comme(db, s.gerantA, (tx) => tx.query(`update public.clients set tarif_fcfa = 2500 where id = $1`, [portail]));

        // Le gérant émet aussi un lot pour lui-même et l'imprime (lecture des codes).
        const sien = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.emettre_lot_etiquettes(12, $1, 'Pour Nsam')`, [s.entA]));
        const lus = await comme(db, s.gerantA, (tx) => valeur(tx, `select count(*)::int from public.etiquettes where lot_id = $1`, [sien]));
        if (lus !== 12) throw new Error(`planche du gérant : ${lus} codes sur 12`);
        if (!(await valeur(db, `select emis_par_equipe = false and confie_le is not null from public.etiquettes_lots where id = $1`, [sien]))) {
          throw new Error('lot du gérant mal enregistré');
        }

        // Un lot entamé ne change plus de précollecteur ; un lot intact, si.
        if (await accepte(db, s.admin, `select public.confier_lot_etiquettes($1, null)`, [lot])) throw new Error('lot entamé repris');
        await comme(db, s.admin, (tx) => tx.query(`select public.confier_lot_etiquettes($1, null)`, [sien]));
      });
    },
  },
  {
    id: 'paiement-direct',
    titre: 'Paiement direct : le gérant fixe ses moyens, l’abonné les lit et déclare « J’ai payé » (espace et lien), le gérant valide ou rejette ; Notch Pay fermé puis rouvert',
    async jouer(db, s) {
      if (!(await avec0037(db))) return;
      // Le gérant de A : code marchand MTN, numéro Orange (remplacé ensuite).
      await comme(db, s.gerantA, async (tx) => {
        await tx.query(`select public.definir_moyen_encaissement('mtn', 'code_marchand', ' 123 456 ', 'Propreté A')`);
        await tx.query(`select public.definir_moyen_encaissement('orange', 'numero', '+237 699 00 11 22', 'Propreté A')`);
        await tx.query(`select public.definir_moyen_encaissement('orange', 'numero', '699001133', 'Propreté  A   SARL')`);
      });
      const moyens = (await db.query(
        `select operateur, type, valeur, titulaire from public.moyens_encaissement where entreprise_id = $1 order by operateur`, [s.entA])).rows;
      const attendus = [
        { operateur: 'mtn', type: 'code_marchand', valeur: '123456', titulaire: 'Propreté A' },
        { operateur: 'orange', type: 'numero', valeur: '699001133', titulaire: 'Propreté A SARL' },
      ];
      if (JSON.stringify(moyens) !== JSON.stringify(attendus)) throw new Error(`moyens enregistrés : ${JSON.stringify(moyens)}`);
      for (const [refus, args] of [
        ['code MTN à 5 chiffres', `'mtn', 'code_marchand', '12345', 'Propreté A'`],
        ['numéro hors format', `'orange', 'numero', '233001122', 'Propreté A'`],
        ['titulaire vide', `'mtn', 'numero', '677001122', ' '`],
      ]) {
        if (await accepte(db, s.gerantA, `select public.definir_moyen_encaissement(${args})`)) throw new Error(`accepté : ${refus}`);
      }

      // L'abonné de A et l'agent les lisent ; un compte étranger, non.
      const lus = (qui) => comme(db, qui, (tx) => valeur(tx, `select count(*)::int from public.moyens_encaissement where entreprise_id = $1`, [s.entA]));
      if ((await lus(s.menage)) !== 2) throw new Error('l’abonné ne voit pas les moyens de son précollecteur');
      if ((await lus(s.employe)) !== 2) throw new Error('l’agent ne voit pas les moyens de son entreprise');
      if ((await lus(s.victime)) !== 0) throw new Error('un compte étranger voit les moyens de A');

      // Un nouvel abonné de A : fiche, facture de 3 500 FCFA, compte rattaché.
      const { client, facture } = await comme(db, s.gerantA, (tx) => factureNeuveA(tx, s, 'Foyer paiement direct'));
      const code = await valeur(db, `select code from public.clients where id = $1`, [client]);
      const abonne = await creerCompte(db, `direct.${Date.now()}@test.cm`);
      await comme(db, abonne, (tx) => tx.query(`select public.rattacher_mon_compte($1, '677000998')`, [code]));

      // Une référence du jeu de démonstration n'est jamais un reçu.
      if (await accepte(db, abonne, `select public.declarer_paiement($1, 'mtn_momo', 'demo-1234', 1000)`, [facture])) {
        throw new Error('référence « DEMO-… » acceptée comme reçu');
      }

      // « J'ai payé » depuis son espace : 2 000 FCFA par MTN, identifiant recopié avec des espaces.
      const p1 = await comme(db, abonne, (tx) =>
        valeur(tx, `select public.declarer_paiement($1, 'mtn_momo', ' mp261217.1234.x1 ', 2000)`, [facture]));
      const l1 = (await db.query(
        `select statut, declare_par_abonne, reference, created_by from public.paiements_clients where id = $1`, [p1])).rows[0];
      if (l1.statut !== 'a_valider' || !l1.declare_par_abonne || l1.reference !== 'MP261217.1234.X1' || l1.created_by !== abonne) {
        throw new Error(`déclaration : ${JSON.stringify(l1)}`);
      }
      if ((await valeur(db, `select statut from public.factures where id = $1`, [facture])) !== 'emise') throw new Error('facture réglée par une simple déclaration');
      // Le gérant la voit dans ses paiements à valider, et la valide.
      if ((await comme(db, s.gerantA, (tx) => valeur(tx,
        `select count(*)::int from public.paiements_clients where id = $1 and statut = 'a_valider' and declare_par_abonne`, [p1]))) !== 1) {
        throw new Error('le gérant ne voit pas la déclaration');
      }
      await comme(db, s.gerantA, (tx) => tx.query(`select public.valider_paiement($1, true)`, [p1]));

      // Le reste (1 500) par le lien WhatsApp, sans compte : le serveur déclare.
      const jeton = await comme(db, s.gerantA, (tx) => valeur(tx, `select public.creer_lien_paiement($1)`, [facture]));
      const p2 = await comme(db, 'service', (tx) =>
        valeur(tx, `select public.declarer_paiement_par_lien($1, 'orange_money', 'CI261217.0001.B2', 1500)`, [jeton]));
      if ((await valeur(db, `select created_by from public.paiements_clients where id = $1`, [p2])) !== null) {
        throw new Error('auteur posé sur une déclaration sans compte');
      }
      // Rien reçu : le gérant rejette ; le même identifiant peut alors être redéclaré.
      await comme(db, s.gerantA, (tx) => tx.query(`select public.valider_paiement($1, false)`, [p2]));
      const p3 = await comme(db, 'service', (tx) =>
        valeur(tx, `select public.declarer_paiement_par_lien($1, 'orange_money', 'ci261217.0001.b2', 1500)`, [jeton]));
      await comme(db, s.gerantA, (tx) => tx.query(`select public.valider_paiement($1, true)`, [p3]));
      if ((await valeur(db, `select statut from public.factures where id = $1`, [facture])) !== 'payee') throw new Error('facture pas réglée');
      if (await accepte(db, abonne, `select public.declarer_paiement($1, 'mtn_momo', 'MP261217.9999', 100)`, [facture])) {
        throw new Error('déclaration acceptée sur une facture réglée');
      }

      // Le gérant enregistre lui-même un MoMo reçu : identifiant libre, toujours unique.
      await comme(db, s.gerantA, async (tx) => {
        const { client: c2, facture: f2 } = await factureNeuveA(tx, s, 'Foyer paiement noté');
        await tx.query(
          `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode, reference)
           values ($1, $2, $3, 3500, 'mtn_momo', 'MP261217.5555')`, [f2, s.entA, c2]);
      });

      // Jeu de démonstration : les mêmes références « DEMO-… » chez chaque
      // précollecteur (14 paiements ainsi en production le 21/12/2026).
      for (const [gerant, ent] of [[s.gerantA, s.entA], [s.gerantB, s.entB]]) {
        await comme(db, gerant, async (tx) => {
          const c = await valeur(tx,
            `insert into public.clients (entreprise_id, nom, telephone) values ($1, 'Foyer démo paiement', '677000913') returning id`, [ent]);
          const f = await valeur(tx,
            `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
             values ($1, $2, current_date, current_date + 30, 3500, current_date + 7) returning id`, [ent, c]);
          await tx.query(
            `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode, reference)
             values ($1, $2, $3, 3500, 'mtn_momo', 'DEMO-1000')`, [f, ent, c]);
        });
      }

      // Interrupteur fermé : le paiement en ligne ne se rouvre pas ; rouvert : si.
      await enLigneFerme(db, async () => {
        if (await accepte(db, 'service', `update public.entreprises set paiement_statut = 'actif' where id = $1`, [s.entD])) {
          throw new Error('paiement en ligne rouvert malgré l’interrupteur');
        }
      });
      await comme(db, 'service', (tx) => tx.query(`update public.entreprises set paiement_statut = 'actif' where id = $1`, [s.entD]));
      await comme(db, 'service', (tx) => tx.query(`update public.entreprises set paiement_statut = 'inactif' where id = $1`, [s.entD]));

      // Le gérant retire un moyen.
      await comme(db, s.gerantA, (tx) => tx.query(`select public.retirer_moyen_encaissement('orange')`));
      if ((await valeur(db, `select count(*)::int from public.moyens_encaissement where entreprise_id = $1`, [s.entA])) !== 1) {
        throw new Error('moyen non retiré');
      }
    },
  },
  {
    id: 'part-myklintown',
    titre: 'Part de MyKlinTown : figée à la validation, hors démonstration et avant le départ ; versement déclaré, confirmé, rejeté, noté ; retard au-delà de 7 jours ; numéros de MyKlinTown',
    async jouer(db, s) {
      if (!(await avec0038(db))) return;
      // Numéros de MyKlinTown : fixés par l'équipe, lus par les gérants, pas par les abonnés.
      await comme(db, s.admin, async (tx) => {
        await tx.query(`select public.definir_moyen_myklintown('mtn', 'code_marchand', '654321', 'MyKlinTown SARL')`);
        await tx.query(`select public.definir_moyen_myklintown('orange', 'numero', '699 11 22 33', 'MyKlinTown SARL')`);
      });
      const lusPar = (qui) => comme(db, qui, (tx) => valeur(tx, `select count(*)::int from public.moyens_myklintown`));
      if ((await lusPar(s.gerantA)) !== 2) throw new Error('le gérant ne voit pas les numéros de MyKlinTown');
      if ((await lusPar(s.menage)) !== 0) throw new Error('un abonné voit les numéros de MyKlinTown');

      // Un précollecteur neuf, pour des chiffres exacts.
      const gerant = await creerCompte(db, `part.${Date.now()}@test.cm`, 'precollecteur');
      const ent = await creerEntreprise(db, gerant, 'Part SARL');
      const part = (id) => valeur(db, `select part_mykt_fcfa from public.paiements_clients where id = $1`, [id]);
      const ids = await comme(db, gerant, async (tx) => {
        const especes = await paiementValide(tx, ent, 3500, 'Foyer espèces');
        const momo = await paiementValide(tx, ent, 2000, 'Foyer MoMo', 'mtn_momo', 'MP2612210010');
        // Démonstration : pas de part.
        const c = await valeur(tx,
          `insert into public.clients (entreprise_id, nom, telephone, est_demo) values ($1, 'Foyer démo part', '677000915', true) returning id`, [ent]);
        const f = await valeur(tx,
          `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
           values ($1, $2, current_date, current_date + 30, 3500, current_date + 7) returning id`, [ent, c]);
        const demo = await valeur(tx,
          `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode) values ($1, $2, $3, 3500, 'especes') returning id`,
          [f, ent, c]);
        // À valider : la part n'existe qu'à la validation.
        const c2 = await valeur(tx, `insert into public.clients (entreprise_id, nom, telephone) values ($1, 'Foyer à valider', '677000917') returning id`, [ent]);
        const f2 = await valeur(tx,
          `insert into public.factures (entreprise_id, client_id, periode_debut, periode_fin, montant_fcfa, echeance)
           values ($1, $2, current_date, current_date + 30, 1000, current_date + 7) returning id`, [ent, c2]);
        const aValider = await valeur(tx,
          `insert into public.paiements_clients (facture_id, entreprise_id, client_id, montant_fcfa, methode, statut) values ($1, $2, $3, 1000, 'especes', 'a_valider') returning id`,
          [f2, ent, c2]);
        return { especes, momo, demo, aValider };
      });
      if ((await part(ids.especes)) !== 350 || (await part(ids.momo)) !== 200) throw new Error('part de 10 % mal figée');
      if ((await part(ids.demo)) !== null) throw new Error('part sur la démonstration');
      if ((await part(ids.aValider)) !== null) throw new Error('part avant la validation');
      await comme(db, gerant, (tx) => tx.query(`select public.valider_paiement($1, true)`, [ids.aValider]));
      if ((await part(ids.aValider)) !== 100) throw new Error('part non figée à la validation');

      // Avant la date de départ : pas de part.
      await db.query(`update public.parametres_plateforme set valeur = to_jsonb((current_date + 1)::text) where cle = 'part_mykt_depuis'`);
      try {
        const tot = await comme(db, gerant, (tx) => paiementValide(tx, ent, 1000, 'Foyer avant le départ'));
        if ((await part(tot)) !== null) throw new Error('part due avant la date de départ');
      } finally {
        await db.query(`update public.parametres_plateforme set valeur = '"2026-12-17"' where cle = 'part_mykt_depuis'`);
      }

      const solde = async () => (await comme(db, gerant, (tx) => tx.query(`select * from public.parts_myklintown()`))).rows;
      let [l] = await solde();
      if (Number(l.du_fcfa) !== 650 || Number(l.reste_fcfa) !== 650 || l.jours_retard !== 0 || l.delai_jours !== 7) {
        throw new Error(`solde de départ : ${JSON.stringify(l)}`);
      }

      // Le gérant déclare 300 par MTN : en attente ; l'équipe confirme.
      const v1 = await comme(db, gerant, (tx) => valeur(tx, `select public.declarer_versement_part('mtn_momo', ' mp261221.0100 ', 300)`));
      [l] = await solde();
      if (Number(l.en_attente_fcfa) !== 300 || Number(l.reste_fcfa) !== 650) throw new Error(`déclaration : ${JSON.stringify(l)}`);
      await comme(db, s.admin, (tx) => tx.query(`select public.traiter_versement_part($1, true)`, [v1]));
      // Une seconde déclaration rejetée (rien reçu) : jamais sans motif.
      const v2 = await comme(db, gerant, (tx) => valeur(tx, `select public.declarer_versement_part('orange_money', 'CI261221.0101.A', 100)`));
      if (await accepte(db, s.admin, `select public.traiter_versement_part($1, false)`, [v2])) throw new Error('rejet sans motif');
      await comme(db, s.admin, (tx) => tx.query(`select public.traiter_versement_part($1, false, 'Rien reçu sur le numéro Orange')`, [v2]));
      // L'équipe note 50 FCFA reçus en espèces.
      await comme(db, s.admin, (tx) => tx.query(`select public.noter_versement_part($1, 'especes', 'Reçu n° 12', 50)`, [ent]));
      [l] = await solde();
      if (Number(l.verse_fcfa) !== 350 || Number(l.reste_fcfa) !== 300 || Number(l.en_attente_fcfa) !== 0) {
        throw new Error(`après versements : ${JSON.stringify(l)}`);
      }
      const vuParEquipe = await comme(db, s.admin, (tx) => valeur(tx, `select reste_fcfa from public.parts_myklintown() where entreprise_id = $1`, [ent]));
      if (Number(vuParEquipe) !== 300) throw new Error('l’équipe ne voit pas le reste du précollecteur');

      // Retard : les deux premières parts datent de 10 jours ; 350 versés couvrent
      // la première, la seconde attend depuis 10 jours, soit 3 jours de retard.
      await db.query(`update public.paiements_clients set created_at = now() - interval '10 days' where id = any($1::uuid[])`, [[ids.especes, ids.momo]]);
      [l] = await solde();
      if (l.jours_retard !== 3) throw new Error(`retard : ${JSON.stringify(l)}`);

      // Tout versé : plus de retard ; rien au-delà de la part.
      await comme(db, s.admin, (tx) => tx.query(`select public.noter_versement_part($1, 'mtn_momo', 'MP261221.0102', 300)`, [ent]));
      [l] = await solde();
      if (Number(l.reste_fcfa) !== 0 || l.jours_retard !== 0 || l.plus_ancienne_part !== null) throw new Error(`soldé : ${JSON.stringify(l)}`);
      if (await accepte(db, s.admin, `select public.noter_versement_part($1, 'especes', null, 1)`, [ent])) throw new Error('versement au-delà de la part');
    },
  },
  {
    titre: 'Suivi des tâches : en attente, réussie, en échec, en retard, et relevé pg_cron',
    async jouer(db) {
      const etat = async (t) =>
        (await comme(db, 'service', (tx) => tx.query(`select etat from public.etat_taches() where tache = $1`, [t]))).rows[0]?.etat;
      const noter = (ok) => comme(db, 'service', (tx) => tx.query(`select public.noter_tache('identites', $1)`, [ok]));
      const attendre = async (t, voulu) => {
        const lu = await etat(t);
        if (lu !== voulu) throw new Error(`${t} : ${lu} au lieu de ${voulu}`);
      };
      await attendre('identites', 'en_attente');
      await db.query(`update public.taches_suivies set suivie_depuis = now() - interval '28 hours' where tache = 'identites'`);
      await attendre('identites', 'retard'); // jamais passée : CRON_SECRET absent, tâche retirée de Vercel…
      await noter(true);
      await attendre('identites', 'ok');
      await noter(false);
      await attendre('identites', 'echec');
      await noter(true);
      await db.query(`update public.taches_suivies set dernier_succes = now() - interval '28 hours' where tache = 'identites'`);
      await attendre('identites', 'retard');
      await attendre('rapprochement', 'en_attente');
      let refus = false;
      try {
        await comme(db, 'service', (tx) => tx.query(`select public.noter_tache('inconnue', true)`));
      } catch {
        refus = true;
      }
      if (!refus) throw new Error('tâche inconnue acceptée');

      // pg_cron n'existe pas ici : la tâche est signalée. Puis un faux journal.
      await attendre('indicateurs', 'absente');
      await db.exec(`create schema cron;
        create table cron.job (jobid bigint, jobname text, active boolean);
        create table cron.job_run_details (jobid bigint, status text, start_time timestamptz);
        insert into cron.job values (1, 'mkt-releves-indicateurs', true);`);
      try {
        await attendre('indicateurs', 'retard');
        await db.exec(`insert into cron.job_run_details values (1, 'succeeded', now() - interval '28 hours')`);
        await attendre('indicateurs', 'retard');
        await db.exec(`insert into cron.job_run_details values (1, 'succeeded', now() - interval '2 hours'), (1, 'running', now())`);
        await attendre('indicateurs', 'ok');
        await db.exec(`insert into cron.job_run_details values (1, 'failed', now() - interval '1 hour')`);
        await attendre('indicateurs', 'echec');
        await db.exec(`update cron.job set active = false`);
        await attendre('indicateurs', 'absente');
      } finally {
        await db.exec(`drop schema cron cascade`);
      }
    },
  },
  {
    titre: 'Observateur : lit l’administration, ni les abonnés ni les CNI, et ne modifie rien',
    async jouer(db, s) {
      // Un parcours précédent a rejoué 0016, qui remet les anciennes fonctions de supervision : 0041 puis 0042, contrôle « OK » compris.
      for (const numero of ['20261228000041', '20261228000042', '20261228000042']) {
        const r = await db.exec(migration(numero));
        const ko = r.at(-1).rows.filter((x) => x.resultat !== 'OK' && numero.endsWith('42')); // le contrôle de 0041 décrit l'état d'avant 0042
        if (ko.length) throw new Error(`${numero} : ${JSON.stringify(ko)}`);
      }
      const id = await creerCompte(db, 'observateur@test.cm');
      const chiffres = (tx) => tx.query(`select (select count(*)::int from public.supervision_zones()) as zones,
        (select count(*)::int from public.supervision_precollecteurs()) as precos,
        (select coalesce(sum(prevues), 0)::int from public.supervision_activite(12)) as passages,
        (select coalesce(sum(nombre), 0)::int from public.supervision_demandes()) as demandes`).then((r) => r.rows[0]);

      // Compte ordinaire : rien. Et il ne se promeut pas lui-même.
      const avant = await comme(db, id, chiffres);
      if (Object.values(avant).some((x) => x !== 0)) throw new Error(`compte ordinaire : ${JSON.stringify(avant)}`);
      await accepte(db, id, `update public.profiles set role = 'observateur' where id = $1`, [id]);
      if ((await valeur(db, `select role::text from public.profiles where id = $1`, [id])) !== 'citoyen') throw new Error('auto-promotion acceptée');

      await promouvoir(db, 'observateur@test.cm', 'observateur');
      const vu = await comme(db, id, chiffres);
      const equipe = await comme(db, s.admin, chiffres);
      if (JSON.stringify(vu) !== JSON.stringify(equipe) || !vu.zones || !vu.precos) throw new Error(`vu ${JSON.stringify(vu)}, équipe ${JSON.stringify(equipe)}`);
      if (!(await comme(db, id, (tx) => valeur(tx, `select public.indicateurs_pilote('pilote')`)))) throw new Error('indicateurs refusés');
      if (!(await comme(db, id, (tx) => valeur(tx, `select public.indicateurs_pilote('YDE3')`)))) throw new Error('indicateurs d’une commune refusés');
      // Il lit les tables des pages de l'équipe exactement comme l'administrateur.
      const remplies = ['entreprises', 'entreprise_communes', 'incidents_precollecte', 'etiquettes_lots', 'etiquettes', 'versements_part'];
      const compter = (t) => (tx) => valeur(tx, `select count(*)::int from ${t}`);
      for (const t of ['entreprises', 'entreprise_communes', 'incidents_precollecte', 'accompagnements', 'etiquettes_lots', 'etiquettes',
        'etiquettes_lots_etat', 'comptes_reversement', 'virements', 'paiements_en_ligne', 'versements_part', 'moyens_myklintown',
        'parts_myklintown()', 'soldes_reversement()']) {
        const [lui, admin] = [await comme(db, id, compter(`public.${t}`)), await comme(db, s.admin, compter(`public.${t}`))];
        if (!admin && remplies.includes(t)) throw new Error(`${t} est vide : la comparaison ne prouve rien`);
        if (lui !== admin) throw new Error(`${t} : ${lui} ligne(s) au lieu de ${admin}`);
      }
      // Fichiers : preuve d'incident et permis, oui ; photo de passage et CNI, non.
      await db.transaction(async (tx) => {
        await tx.query(`update public.incidents_precollecte set media_path = 'obs/incident.jpg' where id = $1`, [s.incidentA]);
        await tx.query(`insert into storage.objects (bucket_id, name) values ('preuves', 'obs/incident.jpg'), ('preuves', 'obs/passage.jpg'),
          ('dossiers', 'obs/autre.pdf'), ('identites', 'obs/cni.jpg')`);
        await tx.exec(`set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true);`);
        const vus = (await tx.query(`select name from storage.objects where name like 'obs/%'`)).rows.map((r) => r.name);
        await tx.rollback();
        if (vus.join() !== 'obs/incident.jpg') throw new Error(`fichiers vus : ${vus.join()}`);
      });

      // Aucune ligne nominative.
      for (const t of ['clients', 'clients_notes', 'factures', 'paiements_clients', 'collectes', 'employes', 'pieces_identite', 'positions_tournee',
        'entreprise_membres', 'tournees_precollecte', 'demandes_abonnement', 'demandes_devis', 'demandes_acces', 'codes_agrement', 'menages', 'paiements']) {
        const n = await comme(db, id, (tx) => valeur(tx, `select count(*)::int from public.${t}`)).catch(() => 0);
        if (n) throw new Error(`lit ${n} ligne(s) de ${t}`);
      }
      if ((await comme(db, id, (tx) => valeur(tx, `select count(*)::int from public.profiles where id <> $1`, [id])))) throw new Error('lit d’autres profils');

      // Aucune écriture : on compte les lignes réellement touchées.
      const ecrit = (sql) => comme(db, id, async (tx) => (await tx.query(sql)).affectedRows ?? 0).catch(() => 0);
      for (const sql of [
        `update public.parametres_plateforme set description = description`,
        `update public.zones set nom = nom`,
        `delete from public.zone_affectations`,
        `update public.entreprises set statut = statut`,
        `update public.incidents_precollecte set statut = statut`,
        `update public.kpi_releves set mode = mode`,
        `insert into public.entreprise_communes (entreprise_id, commune_id) select e.id, k.id from public.entreprises e, public.communes k on conflict do nothing`,
        `update public.etiquettes_lots set libelle = libelle`,
        `update public.etiquettes set code = code`,
        `update public.profiles set nom_complet = nom_complet where id <> '${id}'`,
        `update public.secteurs set nom = nom`,
        `insert into public.zones (nom, contour) select nom || ' bis', contour from public.zones limit 1`,
      ]) {
        // La requête est bonne : jouée par la base elle-même (puis annulée), elle touche des lignes.
        let temoin = 0;
        await db.transaction(async (tx) => { temoin = (await tx.query(sql)).affectedRows; await tx.rollback(); });
        if (!temoin && !sql.includes('kpi_releves') && !sql.includes('secteurs')) throw new Error(`témoin sans effet : ${sql}`);
        const n = await ecrit(sql);
        if (n) throw new Error(`écriture acceptée (${n}) : ${sql}`);
      }
      if (await accepte(db, id, `select public.statuer_dossier($1, 'valide', null)`, [s.entA])) throw new Error('dossier validé par un observateur');
      if (await accepte(db, id, `select public.confier_lot_etiquettes($1, $2)`, [s.lotA, s.entB])) throw new Error('lot confié par un observateur');
      if (await accepte(db, id, `select public.noter_versement_part($1, 'especes', null, 1)`, [s.entA])) throw new Error('versement noté par un observateur');
      if (await accepte(db, id, `select public.definir_moyen_myklintown('mtn', 'numero', '650000000', 'X')`)) throw new Error('numéro de MyKlinTown changé par un observateur');
      if (await accepte(db, id, `select public.emettre_lot_etiquettes(1, null)`)) throw new Error('étiquettes émises par un observateur');
    },
  },
];
