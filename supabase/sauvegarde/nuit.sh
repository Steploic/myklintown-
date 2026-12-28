#!/usr/bin/env bash
#
# Chaque nuit, dans le dépôt PRIVÉ des sauvegardes (voir nocturne.yml) : faire
# l'archive, la ranger, la relire, puis retirer les anciennes.
#
# Variables : celles de sauvegarder.sh, plus GH_TOKEN et GH_REPO (le dépôt privé).
#
# Les archives sont les fichiers d'une « version » GitHub, sans limite de taille
# totale. On garde les 30 dernières, et la première de chacun des 12 derniers mois.
set -euo pipefail

ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERSION=sauvegardes
erreur() { echo "::error::$1"; exit 1; }
: "${GH_REPO:?Dépôt privé non indiqué}"

travail="$(mktemp -d)"
trap 'rm -rf "$travail"' EXIT

code=0
bash "$ICI/sauvegarder.sh" "$travail/sortie" || code=$?
[ "$code" = 0 ] || [ "$code" = 3 ] || exit "$code"

archive="$(ls "$travail"/sortie/*.tar.gz.age)"
nom="$(basename "$archive")"
gh release view "$VERSION" > /dev/null 2>&1 ||
  gh release create "$VERSION" --title "Sauvegardes" --notes "Archives chiffrées. Pour en ouvrir une : supabase/sauvegarde/README.md du dépôt de l'application."
gh release upload "$VERSION" "$archive"
gh release download "$VERSION" --pattern "$nom" --dir "$travail/relue"
cmp "$archive" "$travail/relue/$nom" || erreur "L'archive relue sur GitHub diffère de celle envoyée."
echo "Rangée et relue : $nom"

gh release view "$VERSION" --json assets --jq '.assets[].name' |
  { grep -E '^myklintown-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}\.tar\.gz\.age$' || true; } | LC_ALL=C sort > "$travail/toutes.txt"
{ tail -n 30 "$travail/toutes.txt"; awk '!vu[substr($0, 12, 7)]++' "$travail/toutes.txt" | tail -n 12; } | LC_ALL=C sort -u > "$travail/gardees.txt"
LC_ALL=C comm -23 "$travail/toutes.txt" "$travail/gardees.txt" | while read -r vieille; do
  gh release delete-asset "$VERSION" "$vieille" --yes
  echo "Retirée : $vieille"
done
echo "$(wc -l < "$travail/gardees.txt") archives gardées"

# L'archive est rangée, mais il faut le savoir : GitHub prévient par e-mail d'un échec.
[ "$code" = 0 ] || erreur "Sauvegarde rangée, mais à regarder : le détail est plus haut."
