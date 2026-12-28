/**
 * Surveillance du site, lancée par .github/workflows/surveillance.yml.
 * Un contrôle raté trois fois de suite fait échouer le script : GitHub envoie
 * alors un e-mail. Sans dépendance et sans secret : elle ne lit que des pages publiques.
 *
 *   node apps/web/scripts/surveillance.mjs             tout contrôler
 *   PAGES_SEULEMENT=1 node …/surveillance.mjs          sans la base ni les tâches
 */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SITE = 'https://myklintown-web.vercel.app';
const ETATS_SAINS = ['ok', 'en_attente'];
const LIBELLES = {
  echec: 'le dernier passage a échoué',
  retard: 'aucun passage réussi dans les délais',
  absente: 'la tâche n’est plus programmée',
};
const NOMS = {
  identites: 'Effacement des photos de CNI',
  rapprochement: 'Rapprochement des paiements',
  reversements: 'Reversements',
  indicateurs: 'Relevé des indicateurs',
};

/** Rend la liste des problèmes d'une réponse (vide : tout va bien). */
export async function lireReponse(chemin, r) {
  if (r.headers.get('x-vercel-mitigated')) {
    return [`${chemin} : Vercel a arrêté le contrôle (${r.status}), le site n’a pas pu être vérifié`];
  }
  if (chemin !== '/api/sante/complet') {
    if (r.status !== 200) return [`${chemin} : réponse ${r.status}`];
    return (await r.text()).includes('MyKlinTown') ? [] : [`${chemin} : la page ne contient pas « MyKlinTown »`];
  }
  if (r.status !== 200 && r.status !== 503) return [`${chemin} : réponse ${r.status}`];
  const etat = await r.json();
  if (etat.base !== 'ok') return ['La base de données ne répond pas au site'];
  const problemes = Object.entries(etat.taches ?? {})
    .filter(([, e]) => !ETATS_SAINS.includes(e))
    .map(([t, e]) => `Tâche « ${NOMS[t] ?? t} » : ${LIBELLES[e] ?? e}`);
  return problemes.length || etat.ok === true ? problemes : [`${chemin} : état anormal`];
}

async function controler(chemin, { site, essais, pause, delai, aller }) {
  let problemes = [];
  for (let i = 1; i <= essais; i++) {
    try {
      const r = await aller(site + chemin, {
        redirect: 'manual',
        headers: { 'user-agent': 'MyKlinTown-surveillance' },
        signal: AbortSignal.timeout(delai),
      });
      problemes = await lireReponse(chemin, r);
    } catch (e) {
      problemes = [`${chemin} : ${e?.name === 'TimeoutError' ? `pas de réponse en ${delai / 1000} s` : 'site injoignable ou réponse illisible'}`];
    }
    if (!problemes.length) break;
    if (i < essais) await new Promise((f) => setTimeout(f, pause));
  }
  return problemes;
}

export async function surveiller({ site = SITE, pagesSeulement = false, essais = 3, pause = 20_000, delai = 15_000, aller = fetch } = {}) {
  const chemins = ['/', '/login', ...(pagesSeulement ? [] : ['/api/sante/complet'])];
  return (await Promise.all(chemins.map((c) => controler(c, { site, essais, pause, delai, aller })))).flat();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problemes = await surveiller({ site: process.env.SITE || SITE, pagesSeulement: process.env.PAGES_SEULEMENT === '1' });
  const texte = problemes.length ? problemes.map((p) => `- ${p}`).join('\n') : 'Tout répond.';
  console.log(texte);
  // « ::error » : le problème s'affiche en tête de l'exécution, là où mène l'e-mail.
  for (const p of problemes) console.log(`::error title=MyKlinTown::${p.replace(/[\r\n%]/g, ' ')}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${texte}\n`);
  process.exitCode = problemes.length ? 1 : 0;
}
