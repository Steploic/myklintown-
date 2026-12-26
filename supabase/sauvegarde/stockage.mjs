#!/usr/bin/env node
/**
 * Fichiers du stockage Supabase (dossiers, pièces d'identité, preuves, logos).
 * L'export de la base ne contient que leur description, pas les fichiers.
 *
 *   node stockage.mjs copier    <liste.ndjson> <dossier>   (sauvegarder.sh)
 *   node stockage.mjs restaurer <dossier>                  (restaurer.sh)
 *
 * Dans l'archive, les fichiers sont numérotés ; INDEX.json dit où va chacun.
 * Code de sortie : 3 si la copie est faite mais qu'un fichier est resté illisible.
 * Variables : SUPABASE_URL, SUPABASE_SECRET_KEY. Aucune dépendance (Node 20+).
 * Le journal n'affiche que des nombres : un chemin contient des identifiants.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const url = process.env.SUPABASE_URL?.replace(/\/+$/, '');
const cle = process.env.SUPABASE_SECRET_KEY;
const [mode, ...args] = process.argv.slice(2);
if (!url || !cle || !['copier', 'restaurer'].includes(mode) || args.length !== (mode === 'copier' ? 2 : 1)) {
  console.error('Usage : node stockage.mjs copier <liste.ndjson> <dossier> | restaurer <dossier>');
  process.exit(2);
}

const INDEX = 'INDEX.json';
const ALERTE = process.env.GITHUB_ACTIONS ? '::error::' : '';
const entetes = { apikey: cle, authorization: `Bearer ${cle}` };
const empreinte = (b) => createHash('sha256').update(b).digest('hex');
const adresse = (f) => `${url}/storage/v1/object/${encodeURIComponent(f.seau)}/${f.chemin.split('/').map(encodeURIComponent).join('/')}`;

/** Trois essais : une coupure passagère ne doit pas faire perdre la nuit. */
async function demander(adr, options = {}) {
  let echec;
  for (let essai = 1; essai <= 3; essai++) {
    try {
      const r = await fetch(adr, { ...options, headers: { ...entetes, ...options.headers } });
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      echec = `réponse ${r.status}`;
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) {
      echec = `pas de réponse (${e.cause?.code ?? e.cause?.message ?? e.message})`;
    }
    await new Promise((ok) => setTimeout(ok, 1000 * essai));
  }
  throw new Error(echec);
}

/** Six fichiers à la fois ; à la première erreur, on n'en commence plus d'autre. */
async function pourChacun(liste, faire) {
  let suivant = 0;
  const travailler = async () => {
    while (suivant < liste.length) {
      const i = suivant++;
      try {
        await faire(liste[i], i);
      } catch (e) {
        suivant = liste.length;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, travailler));
}

async function copier(liste, dossier) {
  const fichiers = (await readFile(liste, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  await mkdir(dossier, { recursive: true, mode: 0o700 });
  await pourChacun(fichiers, async (f, i) => {
    try {
      const contenu = await demander(adresse(f));
      f.fichier = String(i + 1).padStart(6, '0') + (/\.[a-z0-9]{1,5}$/i.exec(f.chemin)?.[0] ?? '');
      f.taille = contenu.length;
      f.sha256 = empreinte(contenu);
      await writeFile(join(dossier, f.fichier), contenu, { mode: 0o600 });
    } catch (e) {
      f.manque = e.message;
      console.log(`${ALERTE}Fichier ${i + 1} (seau ${f.seau}) illisible : ${e.message}`);
    }
  });
  await writeFile(join(dossier, INDEX), JSON.stringify(fichiers, null, 1), { mode: 0o600 });
  const copies = fichiers.filter((f) => !f.manque);
  console.log(`${copies.length} fichier(s) sur ${fichiers.length}, ${Math.round(copies.reduce((n, f) => n + f.taille, 0) / 1024)} Kio`);
  if (copies.length < fichiers.length) process.exitCode = 3;
}

async function restaurer(dossier) {
  const fichiers = JSON.parse(await readFile(join(dossier, INDEX), 'utf8'));
  const copies = fichiers.filter((f) => !f.manque);
  await pourChacun(copies, async (f) => {
    const quoi = `Fichier ${f.fichier} (seau ${f.seau})`;
    const contenu = await readFile(join(dossier, f.fichier));
    if (empreinte(contenu) !== f.sha256) throw new Error(`${quoi} abîmé dans l'archive`);
    const envoi = { method: 'POST', headers: { 'content-type': f.type ?? 'application/octet-stream', 'x-upsert': 'true', ...(f.cache ? { 'cache-control': f.cache } : {}) }, body: contenu };
    await demander(adresse(f), envoi).catch((e) => { throw new Error(`${quoi} non renvoyé : ${e.message}`); });
    // Relu depuis le nouveau projet : c'est le fichier d'origine, octet pour octet.
    const relu = await demander(adresse(f)).catch((e) => { throw new Error(`${quoi} non relu : ${e.message}`); });
    if (empreinte(relu) !== f.sha256) throw new Error(`${quoi} différent après l'envoi`);
  });
  const absents = fichiers.length - copies.length;
  console.log(`${copies.length} fichier(s) renvoyé(s) et relu(s)${absents ? ` ; ${absents} manquai(en)t déjà dans la sauvegarde` : ''}`);
}

try {
  await (mode === 'copier' ? copier(...args) : restaurer(...args));
} catch (e) {
  // Pas de process.exit() : sous Windows, Node plante s'il coupe une connexion.
  console.error(`${ALERTE}${e.message}`);
  process.exitCode = 1;
}
