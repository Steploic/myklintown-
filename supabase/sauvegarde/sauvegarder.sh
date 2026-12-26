#!/usr/bin/env bash
#
# Fabrique une sauvegarde chiffrée de MyKlinTown :
#   base/          export de la base (rôles, structure, données)
#   migrations/    les migrations du dépôt, qui recréent la structure
#   fichiers/      les fichiers du stockage
#   INVENTAIRE.txt lignes, empreintes et droits d'accès, pour contrôler la restauration
#
#   sauvegarder.sh <dossier-de-sortie>
#
# Variables :
#   DB_URL               adresse de la base, mot de passe compris
#   SUPABASE_URL         https://<ref>.supabase.co
#   SUPABASE_SECRET_KEY  clé secrète (elle lit tous les fichiers)
#   CLE_AGE              clé PUBLIQUE age (age1…). Plusieurs clés possibles, séparées
#                        par des espaces : une seule clé privée suffit pour restaurer.
#
# Code de sortie : 0 si tout y est ; 3 si l'archive est faite mais à regarder
# (fichier illisible, base différente des migrations) ; 1 si rien n'est sauvegardé.
# Le journal n'affiche que des tailles et des nombres, jamais une donnée.
set -euo pipefail
umask 077
export PGCLIENTENCODING=UTF8

ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPABASE="$(cd "$ICI/.." && pwd)"
SORTIE="${1:?Usage : sauvegarder.sh <dossier-de-sortie>}"
erreur() { echo "::error::$1"; exit 1; }
sql() { psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -At "$@"; }
inventaire() { sql -f "$ICI/inventaire.sql" | LC_ALL=C sort; }

for v in DB_URL SUPABASE_URL SUPABASE_SECRET_KEY CLE_AGE; do
  [ -n "${!v:-}" ] || erreur "Réglage manquant : $v (voir supabase/sauvegarde/README.md)"
done
for o in supabase psql node age; do command -v "$o" > /dev/null || erreur "Programme manquant : $o"; done
for cle in $CLE_AGE; do
  case "$cle" in age1*) ;; *) erreur "CLE_AGE attend une clé PUBLIQUE age (age1…)" ;; esac
done

mkdir -p "$SORTIE"
SORTIE="$(cd "$SORTIE" && pwd)"
travail="$(mktemp -d)"
trap 'rm -rf "$travail"' EXIT
contenu="$travail/contenu"
mkdir -p "$contenu/base"
code=0

echo "1/3 Base"
inventaire > "$travail/avant.txt"
# Hors du dépôt : la CLI ne doit pas lire supabase/config.toml.
cd "$contenu/base"
supabase db dump --db-url "$DB_URL" --role-only -f roles.sql
supabase db dump --db-url "$DB_URL" -f structure.sql
# Trois tables de Supabase (stockage de vecteurs et d'analyses) sont fermées en
# écriture, donc impossibles à recharger. Nous ne nous en servons pas.
supabase db dump --db-url "$DB_URL" --data-only --use-copy -f donnees.sql \
  -x storage.buckets_vectors -x storage.vector_indexes -x storage.buckets_analytics
inventaire > "$travail/apres.txt"
# Un export vide ou tronqué ne doit pas passer pour une sauvegarde.
for f in roles.sql structure.sql donnees.sql; do [ -s "$f" ] || erreur "$f est vide"; done
grep -q 'CREATE TABLE' structure.sql || erreur "structure.sql ne contient aucune table"
for t in '"auth"."users"' '"public"."entreprises"' '"public"."paiements_clients"' '"storage"."objects"'; do
  grep -qF "COPY $t" donnees.sql || erreur "donnees.sql ne contient pas la table $t"
done
wc -c roles.sql structure.sql donnees.sql
# Une table écrite pendant l'export ne peut pas servir de repère : elle sort de
# l'inventaire, mais ses données sont bien dans la sauvegarde.
cd "$contenu"
LC_ALL=C comm -12 "$travail/avant.txt" "$travail/apres.txt" > INVENTAIRE.txt
grep -q '^table ' INVENTAIRE.txt || erreur "Inventaire vide"
if grep -E '^table storage\.(buckets_vectors|vector_indexes|buckets_analytics) \| [1-9]' "$travail/apres.txt"; then
  echo "::error::Cette table du stockage contient des données, et la sauvegarde ne la prend pas."
  code=3
fi
echo "$(grep -c '^table ' INVENTAIRE.txt) tables contrôlables sur $(grep -c '^table ' "$travail/apres.txt"), $(awk -F' [|] ' '/^table /{n += $2} END {print n + 0}' INVENTAIRE.txt) lignes"
# La restauration rejoue ces migrations : la base doit leur correspondre.
cp -R "$SUPABASE/migrations" "$SUPABASE/EMPREINTE_SCHEMA.sql" .
sql -F ' | ' -f EMPREINTE_SCHEMA.sql > EMPREINTE.txt
grep -v '^INFO' EMPREINTE.txt || true
grep -q '^OK | ' EMPREINTE.txt || { echo "::error::La base ne correspond pas aux migrations du dépôt (détail ci-dessus)."; code=3; }

echo "2/3 Fichiers"
sql -c "
  select json_build_object('seau', bucket_id, 'chemin', name, 'type', metadata->>'mimetype', 'cache', metadata->>'cacheControl')
    from storage.objects where name !~ '(^|/)\.emptyFolderPlaceholder\$' order by bucket_id, name" > "$travail/liste.ndjson"
node "$ICI/stockage.mjs" copier "$travail/liste.ndjson" fichiers || { [ $? = 3 ] || exit 1; code=3; }

echo "3/3 Archive chiffrée"
# shellcheck disable=SC2086  # une clé par ligne : la découpe est voulue
printf '%s\n' $CLE_AGE > "$travail/destinataires.txt"
archive="$SORTIE/myklintown-$(date -u +%Y-%m-%d-%H%M).tar.gz.age"
tar -C "$contenu" -czf - . | age -R "$travail/destinataires.txt" -o "$archive"
[ -s "$archive" ] || erreur "Archive vide"
echo "$(basename "$archive") : $(du -k "$archive" | cut -f1) Kio"
exit "$code"
