#!/usr/bin/env bash
#
# Restaure une sauvegarde dans un projet Supabase NEUF et vide : structure, données,
# fichiers, puis contrôle de chaque table, de chaque droit d'accès et de chaque fichier.
#
#   restaurer.sh <archive.tar.gz.age> <fichier-de-la-clé-privée>
#
# Variables : DB_URL, SUPABASE_URL, SUPABASE_SECRET_KEY du projet NEUF.
# Interrompu (coupure de réseau) ? Relancer la même commande : il reprend.
#
# La structure vient des migrations de l'archive, pas de l'export (structure.sql,
# gardé pour consultation) : l'export de Supabase laisse de côté ce que nous ajoutons
# à ses schémas « auth » et « storage » (profil créé à l'inscription, accès aux
# fichiers) et les tâches planifiées.
set -euo pipefail
umask 077
export PGCLIENTENCODING=UTF8

ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ARCHIVE="${1:?Usage : restaurer.sh <archive.tar.gz.age> <clé-privée>}"
CLE="${2:?Usage : restaurer.sh <archive.tar.gz.age> <clé-privée>}"
erreur() { echo "${GITHUB_ACTIONS:+::error::}$1"; exit 1; }
for v in DB_URL SUPABASE_URL SUPABASE_SECRET_KEY; do [ -n "${!v:-}" ] || erreur "Réglage manquant : $v"; done
for o in age psql node; do command -v "$o" > /dev/null || erreur "Programme manquant : $o (voir README.md, « Restaurer »)"; done
# « tr » : psql termine ses lignes par CR LF sous Windows.
sql() { psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -At "$@" | tr -d '\r'; }
faite() { [ "$(sql -c "select count(*) from restauration.etapes where nom = '$1'")" = 1 ]; }
# Une étape (options de psql) et sa trace.
etape() {
  local nom="$1"
  shift
  if ! faite "$nom"; then
    sql --single-transaction -c 'set client_min_messages = error' "$@" -c "insert into restauration.etapes values ('$nom')" > /dev/null
  fi
}

# Ce qui doit se retrouver à l'identique. Les tables de Supabase changent avec ses
# versions : pour elles, seul compte le nombre de comptes, de seaux et de fichiers.
comparable() {
  awk -F' [|] ' '
    /^table (auth|storage)[.]/ { if ($1 ~ /[.](users|identities|buckets|objects)$/) print $1 " | " $2; next }
    { print }' "$1" | LC_ALL=C sort
}

travail="$(mktemp -d)"
trap 'rm -rf "$travail"' EXIT

echo "1/5 Ouverture de l'archive"
age -d -i "$CLE" "$ARCHIVE" | tar -C "$travail" -xzf - || erreur "Archive illisible : mauvaise clé, ou fichier abîmé."
for f in INVENTAIRE.txt EMPREINTE_SCHEMA.sql base/donnees.sql fichiers/INDEX.json; do
  [ -s "$travail/$f" ] || erreur "Sauvegarde incomplète : $f manque."
done

# Garde-fou : jamais par-dessus une base qui sert déjà.
identifiant="archive $(sha256sum < "$ARCHIVE" | cut -c1-64)"
if [ "$(sql -c "select to_regclass('restauration.etapes') is not null")" = t ]; then
  faite "$identifiant" || erreur "Une restauration a commencé ici avec une autre archive : repartir d'un projet neuf."
  echo "Reprise de la restauration interrompue."
else
  [ "$(sql -c "select (select count(*) from auth.users) + (select count(*) from pg_tables where schemaname = 'public')")" = 0 ] ||
    erreur "Ce projet n'est pas vide : la restauration se fait dans un projet Supabase neuf."
  sql --single-transaction -c 'create schema restauration' -c 'create table restauration.etapes (nom text primary key)' \
    -c "insert into restauration.etapes values ('$identifiant')"
fi

echo "2/5 Structure"
# Nos migrations comptent sur les droits que Supabase donnait d'office aux nouvelles
# tables. Il ne le fait plus sur les projets neufs : sans ces trois lignes, l'appli
# répondrait « permission denied » à tout le monde.
etape droits \
  -c 'alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role' \
  -c 'alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role' \
  -c 'alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role'
for migration in "$travail"/migrations/*.sql; do
  etape "$(basename "$migration")" -f "$migration" || erreur "Migration en échec : $(basename "$migration")"
done
echo "$(ls "$travail"/migrations/*.sql | wc -l) migrations jouées"

echo "3/5 Données"
# Les migrations posent quelques lignes (communes, réglages, textes, seaux) : la
# sauvegarde les contient aussi, on repart donc de tables vides. La table de
# PostGIS (spatial_ref_sys) appartient à l'extension : on n'y touche pas.
{
  echo 'set session_replication_role = replica;'
  echo 'delete from storage.buckets;'
  grep -oE '^COPY "[^"]+"\."[^"]+"' "$travail/base/donnees.sql" | sed 's/^COPY //' |
    grep -vE '^"(auth|storage)"\.|"spatial_ref_sys"' | sed 's/.*/truncate table & cascade;/'
} > "$travail/vider.sql"
etape donnees -f "$travail/vider.sql" -f "$travail/base/donnees.sql"

echo "4/5 Fichiers"
node "$ICI/stockage.mjs" restaurer "$travail/fichiers"

echo "5/5 Contrôle"
sql -f "$ICI/inventaire.sql" > "$travail/inventaire.txt"
comparable "$travail/INVENTAIRE.txt" > "$travail/avant.txt"
comparable "$travail/inventaire.txt" > "$travail/apres.txt"
LC_ALL=C comm -23 "$travail/avant.txt" "$travail/apres.txt" > "$travail/ecarts.txt"
if [ -s "$travail/ecarts.txt" ]; then
  # Noms d'objets, nombres, empreintes et droits : aucune donnée.
  echo "Attendu :"
  head -40 "$travail/ecarts.txt"
  echo "Trouvé :"
  sed 's/ | .*/ | /' "$travail/ecarts.txt" | head -40 | grep -F -f - "$travail/apres.txt" || true
  erreur "La base restaurée diffère de la sauvegarde ($(wc -l < "$travail/ecarts.txt") écart(s))."
fi
sql -F ' | ' -f "$travail/EMPREINTE_SCHEMA.sql" > "$travail/empreinte.txt"
grep -v '^INFO' "$travail/empreinte.txt" || true
grep -q '^OK | ' "$travail/empreinte.txt" || erreur "La structure restaurée diffère de celle attendue."
sql -c 'set client_min_messages = error' -c 'drop schema restauration cascade'
echo "OK : $(grep -c '^table ' "$travail/avant.txt") tables, $(grep -c '^droits ' "$travail/avant.txt") droits d'accès et tous les fichiers sont identiques à la sauvegarde."
