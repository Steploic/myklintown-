/**
 * Comptes et données de TEST, réutilisés d'une exécution à l'autre.
 *
 * - QUELLE BASE : la base de test (`apps/web/.env.test.local` ; en CI, une base
 *   Supabase locale éphémère, voir tests/README.md). La vraie base n'est utilisée que sur demande
 *   explicite (`TESTS_SUR_PROD=1`, par exemple pour vérifier une migration
 *   après l'avoir jouée en production) ; sans base de test ni demande, les
 *   tests REFUSENT de démarrer.
 * - Sur la base de test, les comptes « admin » et « mairie » sont promus
 *   automatiquement (clé secrète du projet de test) : plus aucun test ignoré.
 *   Jamais sur la production.
 * - Les identifiants vivent dans `tests/.fixtures.<base>.local.json` (ignorés
 *   par git : le dépôt est public). Absent ? Il est créé avec un suffixe et un
 *   mot de passe neufs.
 * - Adresses : mkt.test.<clé>.<suffixe>@gmail.com — le motif que
 *   `supabase/NETTOYAGE_TESTS.sql` sait supprimer.
 * - Chaque exécution REMET À ZÉRO les données des entreprises de test avant de
 *   commencer : les tests ne dépendent jamais d'un état laissé par le précédent.
 * - Les zones de test sont tracées EN MER, au large de Kribi : aucun vrai
 *   ménage ne peut y tomber.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const RACINE = path.resolve(__dirname, '..', '..');

function lireFichierEnv(nom: string): Record<string, string> {
  const fichier = path.join(RACINE, nom);
  const brut = fs.existsSync(fichier) ? fs.readFileSync(fichier, 'utf8') : '';
  const env: Record<string, string> = {};
  for (const ligne of brut.split(/\r?\n/)) {
    if (!ligne.includes('=') || ligne.trim().startsWith('#')) continue;
    const i = ligne.indexOf('=');
    env[ligne.slice(0, i).trim()] = ligne.slice(i + 1).trim();
  }
  return env;
}

/** 'test' (par défaut) ou 'production' (sur demande explicite seulement). */
export const BASE: 'test' | 'production' = process.env.TESTS_SUR_PROD === '1' ? 'production' : 'test';
const FICHIER_ENV = BASE === 'production' ? '.env.local' : '.env.test.local';
if (BASE === 'test' && !fs.existsSync(path.join(RACINE, FICHIER_ENV))) {
  throw new Error(
    'Base de test absente : créer apps/web/.env.test.local (voir tests/README.md). ' +
      'Pour lancer les tests sur la VRAIE base, exprès : TESTS_SUR_PROD=1.',
  );
}

/** Variables de la base choisie (le fichier choisi l'emporte sur l'environnement du poste). */
export const ENV_TESTS: Record<string, string> = { ...(process.env as Record<string, string>), ...lireFichierEnv(FICHIER_ENV) };
export const SUPABASE_URL = ENV_TESTS.NEXT_PUBLIC_SUPABASE_URL!;
export const SUPABASE_ANON = ENV_TESTS.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!SUPABASE_URL || !SUPABASE_ANON) {
  throw new Error(`NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY absents (apps/web/${FICHIER_ENV}).`);
}
/** Projet Supabase de production (le pilote) : jamais visé sans TESTS_SUR_PROD=1. */
const PROJET_PRODUCTION = 'xglomngvjsgbwobiwfqp';
const hote = (url: string | undefined): string => {
  try {
    return new URL(url ?? '').host.toLowerCase();
  } catch {
    return '';
  }
};
if (BASE === 'test') {
  // Garde-fou : un .env.test.local recopié de la production serait une erreur grave.
  // Comparaison par hôte (une barre finale ou une majuscule ne le trompe pas), et le
  // projet de production est refusé même sans .env.local (worktree, CI).
  const test = hote(SUPABASE_URL);
  const prod = hote(lireFichierEnv('.env.local').NEXT_PUBLIC_SUPABASE_URL);
  if (test.startsWith(`${PROJET_PRODUCTION}.`) || (prod && prod === test)) {
    throw new Error('.env.test.local pointe sur la base de PRODUCTION : refus.');
  }
}

const FICHIER_FIXTURES = path.join(RACINE, 'tests', BASE === 'production' ? '.fixtures.local.json' : '.fixtures.test.local.json');

export interface Identifiants {
  suffixe: string;
  motDePasse: string;
}

export function identifiants(): Identifiants {
  if (fs.existsSync(FICHIER_FIXTURES)) return JSON.parse(fs.readFileSync(FICHIER_FIXTURES, 'utf8'));
  const id = {
    suffixe: String(Date.now()),
    motDePasse: 'Test-' + Math.random().toString(36).slice(2, 10) + '!9',
  };
  fs.writeFileSync(FICHIER_FIXTURES, JSON.stringify(id, null, 2));
  return id;
}

export const emailDe = (cle: string) => `mkt.test.${cle}.${identifiants().suffixe}@gmail.com`;

/**
 * Clé secrète du projet de TEST (SUPABASE_SECRET_KEY de .env.test.local) :
 * certains tests préparent ou nettoient ce qu'aucun compte ne peut écrire
 * (paiement en ligne). Jamais celle de la production : sur la vraie base, ces
 * tests sont ignorés, avec la consigne.
 */
export const CLE_SERVICE: string | undefined = BASE === 'test' ? ENV_TESTS.SUPABASE_SECRET_KEY || undefined : undefined;

/** Client « service » du projet de test (refusé sur la production). */
export const clientServiceTest = (): SupabaseClient => serviceBaseDeTest();

export function clientAnonyme(): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_ANON, { auth: { persistSession: false, autoRefreshToken: false } });
}

export interface Compte {
  sb: SupabaseClient;
  id: string;
  email: string;
  role: string;
}

/** Connexion au compte de test `cle` ; création s'il n'existe pas encore. */
export async function compte(cle: string, roleDemande: 'citoyen' | 'precollecteur' | string = 'citoyen'): Promise<Compte> {
  const sb = clientAnonyme();
  const email = emailDe(cle);
  const { motDePasse } = identifiants();
  let { data, error } = await sb.auth.signInWithPassword({ email, password: motDePasse });
  if (error && BASE === 'test' && ENV_TESTS.SUPABASE_SECRET_KEY) {
    // Base de test : compte créé (ou débloqué) par la clé secrète — sans e-mail
    // de confirmation envoyé à une adresse qui n'existe pas, sans limite de débit.
    // Le déclencheur d'inscription (rôle lu dans les métadonnées) joue quand même.
    await creerSurBaseDeTest(email, motDePasse, { nom_complet: `Test ${cle}`, role: roleDemande, telephone: '690000000' });
    ({ data, error } = await sb.auth.signInWithPassword({ email, password: motDePasse }));
    if (error) throw new Error(`Connexion du compte ${cle} sur la base de test : ${error.message}`);
  } else if (error) {
    const r = await sb.auth.signUp({
      email,
      password: motDePasse,
      options: { data: { nom_complet: `Test ${cle}`, role: roleDemande, telephone: '690000000' } },
    });
    if (r.error || !r.data.session) throw new Error(`Création du compte ${cle} : ${r.error?.message ?? 'pas de session'}`);
    ({ data, error } = await sb.auth.signInWithPassword({ email, password: motDePasse }));
    if (error) throw error;
  }
  const userId = data.user!.id;
  const lireRole = async () => ((await sb.from('profiles').select('role').eq('id', userId).single()).data as { role: string } | null)?.role ?? '?';
  let role = await lireRole();
  // Base de test : les comptes « admin » et « mairie » reçoivent leur rôle d'office.
  const voulu = ROLES_PROMUS[cle];
  if (voulu && role !== voulu && BASE === 'test') {
    await promouvoirSurBaseDeTest(email, voulu);
    role = await lireRole();
  }
  return { sb, id: userId, email, role };
}

const ROLES_PROMUS: Record<string, 'admin' | 'mairie' | 'observateur'> = { admin: 'admin', observateur: 'observateur', mairie: 'mairie', mairieDouala: 'mairie' };

/**
 * Commune des comptes de test (Mairie, précollecteurs) : Yaoundé III. Depuis la
 * migration 20261019000016, une Mairie ne supervise que sa commune.
 */
export const COMMUNE_TEST = 'YDE3';

/** Identifiant d'une commune par son code (référentiel lisible sans compte). */
export async function communeId(code: string = COMMUNE_TEST): Promise<string | null> {
  const { data } = await clientAnonyme().from('communes').select('id').eq('code', code).maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

/**
 * Accès Mairie ouverts ou fermés (interrupteur `mairies_actives`, migration
 * 20261126000027 : fermés en production). Les tests Mairie les ouvrent ; ceux
 * de « sans Mairie » les ferment puis les rouvrent. Base de TEST seulement.
 * `false` si la base n'a pas l'interrupteur (migration non jouée).
 */
export async function interrupteurMairies(ouverts: boolean): Promise<boolean> {
  if (BASE !== 'test' || !ENV_TESTS.SUPABASE_SECRET_KEY) return false;
  const { data, error } = await serviceBaseDeTest()
    .from('parametres_plateforme')
    .update({ valeur: ouverts ? 1 : 0 })
    .eq('cle', 'mairies_actives')
    .select('cle');
  if (error) throw new Error(`Interrupteur des Mairies : ${error.message}`);
  return (data ?? []).length > 0;
}

/**
 * CNI du responsable exigée ou seulement demandée (interrupteur
 * `cni_responsable_obligatoire`, migration 20261130000035 : demandée en
 * production pendant les tests de l'équipe). Base de TEST seulement. `false`
 * si la base n'a pas l'interrupteur (migration non jouée).
 */
export async function interrupteurCni(exigee: boolean): Promise<boolean> {
  if (BASE !== 'test' || !ENV_TESTS.SUPABASE_SECRET_KEY) return false;
  const { data, error } = await serviceBaseDeTest()
    .from('parametres_plateforme')
    .update({ valeur: exigee ? 1 : 0 })
    .eq('cle', 'cni_responsable_obligatoire')
    .select('cle');
  if (error) throw new Error(`Interrupteur de la CNI : ${error.message}`);
  return (data ?? []).length > 0;
}

/**
 * Interrupteur du paiement en ligne Notch Pay (migration 20261217000037), fermé
 * en production depuis le 17/12/2026 : les tests de l'ancien paiement en ligne
 * le rouvrent le temps de leur exécution. `false` si la base n'a pas l'interrupteur.
 */
export async function interrupteurPaiementEnLigne(ouvert: boolean): Promise<boolean> {
  if (BASE !== 'test' || !ENV_TESTS.SUPABASE_SECRET_KEY) return false;
  const { data, error } = await serviceBaseDeTest()
    .from('parametres_plateforme')
    .update({ valeur: ouvert ? 1 : 0 })
    .eq('cle', 'paiement_en_ligne_ouvert')
    .select('cle');
  if (error) throw new Error(`Interrupteur du paiement en ligne : ${error.message}`);
  return (data ?? []).length > 0;
}

/**
 * Dernier jour du pilote (réglage `pilote_periode`). La migration 20261013000011
 * le pose au 31/12/2026 ; la production l'a prolongé au 31/03/2027. Base de TEST
 * seulement. Rend l'ancien dernier jour, à remettre après l'essai ; `null` si la
 * base n'a pas ce réglage.
 */
export async function finDuPilote(fin: string): Promise<string | null> {
  if (BASE !== 'test' || !ENV_TESTS.SUPABASE_SECRET_KEY) return null;
  const parametres = () => serviceBaseDeTest().from('parametres_plateforme');
  const lu = await parametres().select('valeur').eq('cle', 'pilote_periode').maybeSingle();
  if (lu.error) throw new Error(`Période du pilote : ${lu.error.message}`);
  const avant = lu.data?.valeur as { debut: string; fin: string } | undefined;
  if (!avant) return null;
  const { error } = await parametres().update({ valeur: { ...avant, fin } }).eq('cle', 'pilote_periode');
  if (error) throw new Error(`Période du pilote : ${error.message}`);
  return avant.fin;
}

/** La base cloisonne-t-elle la Mairie par commune (migration 20261019000016) ? */
export async function avecCommunesMairie(sb: SupabaseClient): Promise<boolean> {
  return !(await sb.from('mairie_communes').select('commune_id').limit(1)).error;
}

/** Client « service » du projet de TEST. Refusé sur la production. */
function serviceBaseDeTest(): SupabaseClient {
  const cle = ENV_TESTS.SUPABASE_SECRET_KEY;
  if (BASE !== 'test' || !cle) throw new Error('Clé secrète utilisable seulement sur la base de test.');
  return createClient(SUPABASE_URL, cle, { auth: { persistSession: false, autoRefreshToken: false } });
}

/**
 * Passages déjà faits (ou datés d'avant hier), pour PRÉPARER un test. Depuis la
 * migration 0031, le gérant ne les écrit plus en direct : ils se déclarent sur
 * le terrain (scan, pointage). Clé secrète du projet de TEST seulement.
 */
export async function passagesFaitsDeTest(lignes: Record<string, unknown>[]): Promise<{ id: string }[]> {
  const { data, error } = await serviceBaseDeTest().from('collectes').insert(lignes).select('id');
  if (error) throw new Error(`Passages de test : ${error.message}`);
  return (data ?? []) as { id: string }[];
}

async function creerSurBaseDeTest(email: string, motDePasse: string, metadonnees: Record<string, string>) {
  const admin = serviceBaseDeTest().auth.admin;
  const r = await admin.createUser({ email, password: motDePasse, email_confirm: true, user_metadata: metadonnees });
  if (!r.error) return;
  // Déjà là (essai précédent, ou inscrit sans confirmation) : on le confirme et on remet le mot de passe.
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const u = data.users.find((x) => x.email?.toLowerCase() === email.toLowerCase());
    if (u) {
      const m = await admin.updateUserById(u.id, { password: motDePasse, email_confirm: true });
      if (m.error) throw m.error;
      return;
    }
    if (data.users.length < 200) break;
  }
  throw new Error(`Création de ${email} sur la base de test : ${r.error.message}`);
}

/** Promotion par la clé secrète du projet de TEST. Jamais sur la production. */
async function promouvoirSurBaseDeTest(email: string, role: 'admin' | 'mairie' | 'observateur') {
  if (BASE !== 'test' || !ENV_TESTS.SUPABASE_SECRET_KEY) return;
  const service = serviceBaseDeTest();
  const { error } = await service.rpc('promouvoir_utilisateur', { p_email: email, p_role: role });
  if (error) throw new Error(`Promotion de ${email} en ${role} sur la base de test : ${error.message}`);
}

export interface Precollecteur extends Compte {
  entrepriseId: string;
}

/** Compte précollecteur de test avec son entreprise (commune de test par défaut), données remises à zéro. */
export async function precollecteur(cle: string, nomEntreprise: string, communeEntreprise: string = COMMUNE_TEST): Promise<Precollecteur> {
  const c = await compte(cle, 'precollecteur');
  if (c.role !== 'precollecteur') throw new Error(`${cle} devrait être précollecteur, il est ${c.role}`);
  let { data } = await c.sb.from('entreprise_membres').select('entreprise_id').eq('user_id', c.id).maybeSingle();
  if (!data) {
    // Depuis la migration 20261013000012, un code d'agrément de la Mairie est exigé.
    const code = await codeAgrementDeTest(nomEntreprise, communeEntreprise);
    const r = await c.sb.rpc('creer_mon_entreprise', {
      p_nom: nomEntreprise,
      p_telephone: '690000001',
      p_siege: 'Test',
      ...(code ? { p_code: code } : {}),
    });
    if (r.error) throw r.error;
    data = { entreprise_id: r.data as string };
  }
  const entrepriseId = (data as { entreprise_id: string }).entreprise_id;
  // Rattachée à la commune de test : la Mairie de test la supervise (migration
  // 20261019000016). Seule la clé de service la change (colonne « système »).
  if (BASE === 'test' && ENV_TESTS.SUPABASE_SECRET_KEY) {
    const commune = await communeId(communeEntreprise);
    if (commune) {
      await serviceBaseDeTest().from('entreprises').update({ commune_id: commune }).eq('id', entrepriseId).is('commune_id', null);
    }
  }
  await reinitialiser(c.sb, entrepriseId);
  return { ...c, entrepriseId };
}

/**
 * Code d'agrément délivré sur la base de TEST (clé secrète), comme le ferait la
 * Mairie de la commune de test. null si la base ne connaît pas encore les
 * codes, ou hors base de test.
 */
export async function codeAgrementDeTest(destinataire: string, codeCommune: string = COMMUNE_TEST): Promise<string | null> {
  if (BASE !== 'test' || !ENV_TESTS.SUPABASE_SECRET_KEY) return null;
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const code = Array.from(crypto.randomBytes(10), (o) => alphabet[o % 32]).join('');
  const { error } = await serviceBaseDeTest()
    .from('codes_agrement')
    .insert({ code, destinataire: `Test ${destinataire}`.slice(0, 120), commune_id: await communeId(codeCommune) });
  return error ? null : code;
}

/** Efface les données d'exploitation d'une entreprise de test (cascade SQL). */
export async function reinitialiser(sb: SupabaseClient, entrepriseId: string) {
  await purgerDonneesDeTest(sb, entrepriseId);
  // Les incidents ne se suppriment pas (ce sont des preuves) : on clôt ceux des essais précédents.
  await sb.from('incidents_precollecte').update({ statut: 'resolu' }).eq('entreprise_id', entrepriseId).neq('statut', 'resolu');
}

/**
 * Depuis la migration 20261019000014, une facture ne se supprime plus, ni un
 * client facturé (même avec la clé de service). Les données de TEST passent
 * par `purger_donnees_de_test` : clé de service du projet de test, et
 * entreprise dont tous les membres sont des comptes mkt.test.….
 *
 * Sans liste : toute l'exploitation de l'entreprise (clients et leurs
 * factures, tournées, employés, tricycles, numérotation remise à zéro) ;
 * avec une liste : ces fiches client-là.
 *
 * Repli (base sans 0014, ou vraie base sans clé de service) : suppression par
 * le gérant, comme avant ; sur la vraie base, les clients facturés restent
 * (à effacer avec supabase/NETTOYAGE_TESTS.sql).
 */
export async function purgerDonneesDeTest(sb: SupabaseClient, entrepriseId: string, clients?: string[]) {
  if (clients && !clients.length) return;
  if (CLE_SERVICE) {
    const { error } = await serviceBaseDeTest().rpc('purger_donnees_de_test', { p_entreprise: entrepriseId, p_clients: clients ?? null });
    if (!error) return;
    if (!/could not find the function|does not exist/i.test(error.message)) throw new Error(`Purge des données de test : ${error.message}`);
  }
  if (clients) {
    for (const id of clients) await sb.from('clients').delete().eq('id', id).eq('entreprise_id', entrepriseId);
    return;
  }
  for (const table of ['clients', 'tournees_precollecte', 'employes', 'tricycles'] as const) {
    const { error } = await sb.from(table).delete().eq('entreprise_id', entrepriseId);
    if (!error) continue;
    if (table === 'clients' && /factures/i.test(error.message)) {
      // Vraie base, sans clé de service : on retire ce qui peut l'être, fiche par fiche.
      const { data } = await sb.from('clients').select('id').eq('entreprise_id', entrepriseId);
      for (const c of (data ?? []) as { id: string }[]) await sb.from('clients').delete().eq('id', c.id);
      continue;
    }
    throw new Error(`Remise à zéro ${table} : ${error.message}`);
  }
}

/** Fiches client de test choisies par nom ou par quartier, effacées avec leurs factures. */
export async function supprimerClientsDeTest(sb: SupabaseClient, entrepriseId: string, filtre: { noms?: string[]; quartier?: string }) {
  let q = sb.from('clients').select('id').eq('entreprise_id', entrepriseId);
  if (filtre.noms) q = q.in('nom', filtre.noms);
  if (filtre.quartier) q = q.eq('quartier', filtre.quartier);
  const { data, error } = await q;
  if (error) throw new Error(`Recherche des fiches de test : ${error.message}`);
  await purgerDonneesDeTest(sb, entrepriseId, ((data ?? []) as { id: string }[]).map((c) => c.id));
}

/**
 * Compte Mairie de test : n'existe qu'après promotion SQL (voir tests/README.md).
 * Sur la base de test, il est rattaché à SA commune (`code`, Yaoundé III par
 * défaut) et à elle seule, par la clé secrète : depuis la migration
 * 20261019000016, une Mairie sans commune ne voit rien. Sur la vraie base, son
 * rattachement se fait à la main (écran « Demandes d'accès »).
 * `communeId` : la commune à donner aux zones qu'il trace.
 */
export async function mairie(cle = 'mairie', code: string = COMMUNE_TEST): Promise<Compte & { promue: boolean; communeId: string | null }> {
  // Les tests Mairie rejouent le monde où chaque Mairie supervise sa commune.
  await interrupteurMairies(true);
  const c = await compte(cle, 'citoyen');
  const promue = c.role === 'mairie' || c.role === 'admin';
  const commune = await communeId(code);
  if (promue && BASE === 'test' && ENV_TESTS.SUPABASE_SECRET_KEY && commune && (await avecCommunesMairie(c.sb))) {
    const service = serviceBaseDeTest();
    await service.from('mairie_communes').delete().eq('user_id', c.id).neq('commune_id', commune);
    const { error } = await service.from('mairie_communes').upsert({ user_id: c.id, commune_id: commune }, { onConflict: 'user_id,commune_id', ignoreDuplicates: true });
    if (error) throw new Error(`Rattachement de ${cle} à ${code} : ${error.message}`);
  }
  if (promue) {
    await c.sb.from('zones').delete().like('nom', 'Zone test%');
  }
  return { ...c, promue, communeId: commune };
}

export async function plans(sb: SupabaseClient) {
  const { data, error } = await sb.from('plans_tarifaires').select('*').eq('actif', true).order('ordre');
  if (error) throw error;
  return data as { id: string; code: string; prix_fcfa: number; duree_mois: number }[];
}

/** Carré en mer au large de Kribi (Atlantique) : aucun domicile réel dedans. */
export function carreEnMer(decalage = 0, cote = 0.02) {
  const lat = 2.5 + decalage;
  const lng = 9.3 + decalage;
  return {
    type: 'Polygon' as const,
    coordinates: [[[lng, lat], [lng + cote, lat], [lng + cote, lat + cote], [lng, lat + cote], [lng, lat]]],
  };
}
export const POINT_EN_MER = { lat: 2.51, lng: 9.31 };

/** Jour de Yaoundé/Douala (UTC+1, sans heure d'été), décalé : le même que `jour_douala()` en base. */
export const iso = (decalageJours = 0) => {
  const d = new Date(Date.now() + 3_600_000 + decalageJours * 86_400_000);
  return d.toISOString().slice(0, 10);
};

/** Image JPEG minimale valide (1×1) pour les tests de stockage. */
export const JPEG_1PX = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
  'base64',
);
