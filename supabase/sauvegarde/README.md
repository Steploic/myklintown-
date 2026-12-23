# Sauvegarde nocturne de la base et des fichiers

Le plan gratuit de Supabase ne garde **aucune** sauvegarde. Le workflow
`.github/workflows/sauvegarde.yml` la remplace : chaque nuit (3 h 30 à Douala),
il exporte la base (rôles, schéma, données) et tous les fichiers du Storage (CNI,
dossiers, preuves, logos), **chiffre** le tout avec [age](https://age-encryption.org)
et le garde 30 jours en artefact GitHub.

Le dépôt est **public** : n'importe quel compte GitHub peut télécharger les
artefacts. C'est pour cela que l'archive est chiffrée avec une clé publique ;
seule la clé privée, gardée hors de GitHub, peut l'ouvrir.

Tant que les quatre réglages ci-dessous manquent, le workflow échoue chaque nuit
(volontairement : une sauvegarde absente ne doit pas passer inaperçue).

## Mise en place (une fois)

1. **Paire de clés age**, sur ton poste (Windows : `winget install FiloSottile.age`) :

   ```
   age-keygen -o cle-sauvegarde-myklintown.txt
   ```

   La commande affiche la clé publique (`age1…`). Le fichier contient la clé
   **privée** : à garder hors du dépôt, en deux exemplaires (clé USB + gestionnaire
   de mots de passe). Perdue, plus aucune sauvegarde ne s'ouvre.

2. **GitHub → Settings → Secrets and variables → Actions** :

   | Type | Nom | Valeur |
   |---|---|---|
   | Secret | `SAUVEGARDE_DB_URL` | Supabase → Connect → **Session pooler** (les machines GitHub n'ont pas d'IPv6), mot de passe compris et encodé (`%40` pour `@`…) |
   | Secret | `SAUVEGARDE_SUPABASE_URL` | `https://<ref>.supabase.co` |
   | Secret | `SAUVEGARDE_SECRET_KEY` | une clé secrète **dédiée** (Supabase → Settings → API Keys → New secret key), révocable sans toucher au site |
   | Variable | `SAUVEGARDE_CLE_AGE` | la clé **publique** `age1…` |

3. **Premier essai** : Actions → « Sauvegarde nocturne » → Run workflow, puis
   télécharger l'artefact et vérifier qu'il s'ouvre (étape 1 ci-dessous).

## Restauration

1. Télécharger l'artefact (Actions → l'exécution → Artifacts), le dézipper, puis :

   ```
   age -d -i cle-sauvegarde-myklintown.txt myklintown-AAAA-MM-JJ.tar.gz.age | tar xzf -
   ```

   On obtient `base/roles.sql`, `base/schema.sql`, `base/data.sql` et
   `stockage/<seau>/…`.

2. **Base** : dans un projet Supabase neuf, suivre le guide officiel
   « Backup and Restore using the CLI »
   (https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore) :

   ```
   psql --single-transaction --variable ON_ERROR_STOP=1 \
     --file base/roles.sql --file base/schema.sql \
     --command 'SET session_replication_role = replica' \
     --file base/data.sql --dbname "$NOUVELLE_DB_URL"
   ```

3. **Fichiers** : renvoyer chaque dossier `stockage/<seau>` dans le seau du même
   nom (tableau de bord Storage, ou `supabase storage cp -r`). Les seaux et leurs
   règles sont déjà recréés par `schema.sql`.

## À savoir

- Une restauration jamais essayée n'est pas une sauvegarde : en faire une à
  blanc (sur un projet jetable) au moins une fois.
- GitHub suspend les tâches planifiées d'un dépôt public sans activité pendant
  60 jours : un e-mail prévient, il suffit de les réactiver.
- Le journal du workflow est public : il n'affiche que des tailles et des
  nombres, jamais un nom de fichier ni une donnée.
