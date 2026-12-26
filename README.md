# MyKlinTown

Plateforme web qui réunit les précollecteurs de déchets et leurs abonnés, au Cameroun. Le précollecteur gère ses abonnés, ses tournées, ses factures et son équipe. L'abonné suit ses passages, paie et signale un problème. Rien à installer : un navigateur suffit, sur téléphone comme sur ordinateur.

Site : <https://myklintown-web.vercel.app>

## Les espaces

| Adresse | Pour qui | Ce qu'on y fait |
|---|---|---|
| `/` | Tout le monde | Découvrir le service, chercher un précollecteur, payer par un lien |
| `/citoyen` | Abonnés | Demander un devis, confirmer un passage, payer, signaler |
| `/precollecteur` | Gérants | Abonnés, tournées, factures, équipe, zones, dossier |
| `/employe` | Chauffeurs et ramasseurs | Tournée du jour, scan des étiquettes QR, espèces ; fonctionne sans réseau |
| `/dashboard` | Équipe MyKlinTown | Vérification des dossiers, supervision, indicateurs |

## Technique

- **Next.js 15** (App Router), React 19 et TypeScript, hébergés sur Vercel
- **Supabase** : Postgres avec PostGIS, authentification et stockage
- **Tailwind CSS**, police Barlow, cartes **Leaflet** et OpenStreetMap
- Monorepo **pnpm** et **Turborepo**

```
apps/web/                  l'application
packages/                  composants, client Supabase, types et réglages partagés
e2e/                       tests dans un navigateur (Playwright)
supabase/migrations/       structure et règles de la base, numérotées
supabase/tests-securite/   tests de la base, hors ligne
docs/CHARTE.md             charte graphique
```

L'essentiel des règles métier et des droits est **dans la base** : règles par ligne (RLS), fonctions et déclencheurs. Une erreur d'écran n'ouvre donc aucune donnée.

## Démarrer

Il faut Node 20 ou plus récent, et pnpm.

```bash
pnpm install
cp apps/web/.env.example apps/web/.env.local   # puis remplir les clés Supabase
pnpm dev                                       # http://localhost:3000
```

Utiliser un projet Supabase à soi, jamais la base de production.

## Tester

| Commande | Quoi |
|---|---|
| `pnpm test`, depuis `apps/web` | Tests unitaires |
| `npm test`, depuis `supabase/tests-securite` | Droits et règles de la base, toutes les migrations rejouées en local |
| Automatique, à chaque pull request | Les deux précédents, plus l'intégration et le navigateur, sur une base jetable |

Détails dans [apps/web/tests/README.md](apps/web/tests/README.md) et [supabase/tests-securite/README.md](supabase/tests-securite/README.md).

## Modifier la base

Chaque changement passe par un nouveau fichier numéroté dans `supabase/migrations/`, qui peut être rejoué sans dommage. Une migration déjà jouée ne se modifie plus : on en écrit une autre.

## À savoir

- Ce dépôt est **public** : aucune clé, aucune donnée personnelle, aucun document de la société. Le dossier `docs/` est ignoré par git, sauf les fichiers cités dans [docs/README.md](docs/README.md).
- `MOBILE_SPEC.md` date de mai 2026 et décrit un ancien projet. Il est gardé pour mémoire.
