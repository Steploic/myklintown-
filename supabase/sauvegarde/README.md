# Sauvegarde et restauration

L'offre gratuite de Supabase ne fait aucune sauvegarde. Chaque nuit à 3 h 30 (heure
de Yaoundé), une copie **chiffrée** de la production part donc dans un dépôt GitHub
**privé** : la base, les fichiers (dossiers, pièces d'identité, preuves, logos) et de
quoi vérifier une restauration.

| Fichier | Rôle |
|---|---|
| `nocturne.yml` | la tâche de nuit, à placer dans le dépôt privé |
| `nuit.sh` | fait l'archive, la range, la relit, retire les anciennes |
| `sauvegarder.sh` | fabrique une archive chiffrée |
| `restaurer.sh` | restaure une archive dans un projet Supabase neuf, puis contrôle tout |
| `stockage.mjs`, `inventaire.sql` | copie des fichiers, inventaire de contrôle |
| `essai.sh`, `essai.mjs` | essai complet, joué par la CI à chaque PR |

**Ce qui est gardé** : les 30 dernières nuits, puis la première de chaque mois pendant
un an. **En cas de problème**, la tâche échoue et GitHub envoie un e-mail. Elle échoue
aussi, après avoir rangé l'archive, si un fichier est illisible ou si la base ne
correspond plus aux migrations du dépôt.

**Qui peut lire une archive** : seulement la personne qui a la clé privée `age`. Ni
GitHub ni Supabase ne l'ont. **Clé perdue, sauvegardes perdues.**

## Mise en service (une fois)

### 1. La clé de chiffrement

Sur votre PC, dans PowerShell :

```powershell
winget install FiloSottile.age
```

Fermer puis rouvrir PowerShell :

```powershell
age-keygen -o "$HOME\Documents\cle-sauvegarde-myklintown.txt"
```

La commande affiche `Public key: age1…`. Cette clé **publique** peut circuler. Le
fichier, lui, contient la clé **privée** : en garder deux copies hors du PC (une clé
USB et un gestionnaire de mots de passe, par exemple), jamais sur GitHub ni WhatsApp.

Un autre associé peut créer sa propre clé. On met alors les deux clés publiques,
séparées par une espace : chacun peut restaurer sans l'autre.

### 2. L'adresse de la base

Ouvrir [Connect → Session pooler](https://supabase.com/dashboard/project/xglomngvjsgbwobiwfqp?showConnect=true&method=session),
copier l'adresse (`postgresql://postgres.…pooler.supabase.com:5432/postgres`), et y
remplacer le mot de passe entre crochets par celui de la base.

Mot de passe inconnu ? En choisir un nouveau dans
[Database access → Password access](https://supabase.com/dashboard/project/xglomngvjsgbwobiwfqp/database/settings#database-password).
Le site ne s'en sert pas : il n'y a pas de coupure. Prendre des lettres et des
chiffres seulement, car un caractère spécial casserait l'adresse.

### 3. Une clé secrète réservée à la sauvegarde

Dans [Project Settings → API Keys](https://supabase.com/dashboard/project/xglomngvjsgbwobiwfqp/settings/api-keys),
créer une clé secrète (`sb_secret_…`) nommée `sauvegarde`. Elle sert à lire les
fichiers. Séparée des autres, elle peut être retirée sans toucher au site.

### 4. Les ranger dans le dépôt privé

Dépôt privé → **Settings → Secrets and variables → Actions** :

| Onglet | Nom | Valeur |
|---|---|---|
| Secrets | `DB_URL` | l'adresse de l'étape 2 |
| Secrets | `SUPABASE_SECRET_KEY` | la clé de l'étape 3 |
| Variables | `CLE_AGE` | la clé publique de l'étape 1 (`age1…`) |

### 5. La première nuit, tout de suite

Dépôt privé → **Actions → Sauvegarde de la nuit → Run workflow**. L'archive apparaît
dans **Releases → Sauvegardes**.

## Restaurer

Il faut un PC avec Git Bash, Node, `age` et `psql` (`winget install
PostgreSQL.PostgreSQL.17`), la clé privée, et ce dépôt.

1. Télécharger l'archive voulue : dépôt privé → **Releases → Sauvegardes**.
2. Créer un projet Supabase **neuf**, dans la même région, avec la même version de
   Postgres. Ne rien y ajouter.
3. Dans Git Bash, à la racine du dépôt :

   ```bash
   export DB_URL='postgresql://postgres.…'        # projet NEUF, Session pooler
   export SUPABASE_URL='https://….supabase.co'    # projet NEUF
   export SUPABASE_SECRET_KEY='sb_secret_…'       # projet NEUF
   bash supabase/sauvegarde/restaurer.sh myklintown-….tar.gz.age cle-sauvegarde-myklintown.txt
   ```

   `psql: command not found` ? L'ajouter d'abord au chemin :
   `export PATH="$PATH:/c/Program Files/PostgreSQL/17/bin"`.

   Le script pose les droits, rejoue les migrations de l'archive, recharge les données
   et les fichiers, puis compare chaque table, chaque droit et chaque fichier à la
   sauvegarde. Il doit finir par `OK`. Coupure de réseau ? Relancer la même commande.
   Il refuse un projet qui contient déjà quelque chose.

4. Rebrancher le site :
   - Supabase → **Authentication → URL Configuration** : l'adresse du site, et
     `https://<site>/**` dans les redirections ; reprendre aussi les autres réglages
     d'**Authentication** (confirmation d'e-mail, envoi des e-mails) ;
   - Vercel → **Settings → Environment Variables** : `NEXT_PUBLIC_SUPABASE_URL`,
     `NEXT_PUBLIC_SUPABASE_ANON_KEY` et `SUPABASE_SECRET_KEY` du projet neuf, puis
     **Redeploy** en décochant le cache de build (ces valeurs sont figées à la
     compilation) ;
   - dépôt privé : `DB_URL`, `SUPABASE_SECRET_KEY`, et l'adresse dans `sauvegarde.yml`.

Les comptes gardent leur mot de passe, mais chacun devra se reconnecter. Les
étiquettes QR restent valables : elles ne contiennent que le code du client.

**Retrouver une seule donnée**, sans rien restaurer :

```bash
mkdir ouverte && age -d -i cle-sauvegarde-myklintown.txt myklintown-….tar.gz.age | tar -xz -C ouverte
```

`ouverte/base/donnees.sql` contient toutes les tables ; `ouverte/fichiers/INDEX.json`
dit à quoi correspond chaque fichier. Effacer le dossier ensuite.

## Vérifier que cela marche vraiment

- **À chaque PR**, la CI sauvegarde la base remplie par les tests navigateur, la
  détruit, repart d'un projet vide, restaure, et exige une base identique (`essai.sh`).
- **Tous les trois mois**, et une première fois dès la mise en service : restaurer une
  vraie archive dans un projet Supabase provisoire, s'y connecter, puis le supprimer.
  C'est le seul essai qui prouve que la clé privée est la bonne.

## À surveiller

- Chaque nuit recopie tous les fichiers. L'offre gratuite de Supabase compte 5 Go de
  trafic par mois : au-delà d'environ 150 Mo de fichiers, passer à l'offre Pro ou ne
  recopier que les nouveaux.
- Une donnée effacée en production (une pièce d'identité, par exemple) reste jusqu'à un
  an dans les archives mensuelles : à dire dans la politique de confidentialité.
- L'archive ne contient pas les réglages du tableau de bord Supabase (e-mails,
  adresses autorisées) ni les variables de Vercel.
