#!/usr/bin/env node
/**
 * Copie de tous les fichiers du Storage Supabase (CNI, dossiers, preuves, logos)
 * dans un dossier local, pour la sauvegarde nocturne (.github/workflows/sauvegarde.yml).
 * Le dump de la base ne contient que les métadonnées des fichiers, pas les fichiers.
 *
 *   node apps/web/scripts/sauvegarde-stockage.mjs <dossier-de-sortie>
 *
 * Variables : SUPABASE_URL (https://<ref>.supabase.co), SUPABASE_SECRET_KEY
 * (clé secrète ou service_role : lecture de tous les seaux).
 *
 * Le journal d'un dépôt public est lisible par tous : il n'affiche que des
 * nombres, jamais un nom de fichier (les chemins contiennent des identifiants).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const sortie = process.argv[2];
const url = process.env.SUPABASE_URL;
const cle = process.env.SUPABASE_SECRET_KEY;
if (!sortie || !url || !cle) {
  console.error(
    'Usage : SUPABASE_URL=… SUPABASE_SECRET_KEY=… node sauvegarde-stockage.mjs <dossier>',
  );
  process.exit(2);
}
const racine = resolve(sortie);
const supabase = createClient(url, cle, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const PAGE = 1000;

/** Tous les chemins de fichiers d'un seau, dossiers parcourus. */
async function lister(seau, prefixe = '') {
  const chemins = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.storage
      .from(seau)
      .list(prefixe, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw new Error(`Liste du seau ${seau} impossible : ${error.message}`);
    for (const e of data) {
      const chemin = prefixe ? `${prefixe}/${e.name}` : e.name;
      // Un dossier n'a pas d'identifiant ; un fichier « .emptyFolderPlaceholder » ne sert à rien.
      if (e.id === null) chemins.push(...(await lister(seau, chemin)));
      else if (e.name !== '.emptyFolderPlaceholder') chemins.push(chemin);
    }
    if (data.length < PAGE) return chemins;
  }
}

/** Chemin local sûr : jamais hors du dossier de sortie. */
function cheminLocal(seau, chemin) {
  const cible = resolve(racine, seau, chemin);
  if (!cible.startsWith(racine + sep))
    throw new Error('Chemin de fichier refusé (sortie du dossier).');
  return cible;
}

const { data: seaux, error } = await supabase.storage.listBuckets();
if (error) {
  console.error(`Seaux illisibles : ${error.message}`);
  process.exit(1);
}

let total = 0;
let octets = 0;
for (const { id: seau } of seaux) {
  const chemins = await lister(seau);
  for (const chemin of chemins) {
    const { data: fichier, error: e } = await supabase.storage.from(seau).download(chemin);
    if (e || !fichier)
      throw new Error(
        `Téléchargement impossible dans le seau ${seau} : ${e?.message ?? 'fichier vide'}`,
      );
    const contenu = Buffer.from(await fichier.arrayBuffer());
    const cible = cheminLocal(seau, chemin);
    await mkdir(dirname(cible), { recursive: true, mode: 0o700 });
    await writeFile(cible, contenu, { mode: 0o600 });
    octets += contenu.length;
  }
  total += chemins.length;
  console.log(`Seau ${seau} : ${chemins.length} fichier(s)`);
}
await writeFile(
  join(racine, 'INVENTAIRE.txt'),
  `${new Date().toISOString()} — ${total} fichier(s), ${octets} octets\n`,
);
console.log(`Stockage : ${total} fichier(s), ${Math.round(octets / 1024)} Kio`);
