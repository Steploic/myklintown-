#!/usr/bin/env bash
#
# Essai complet, dans la CI : sauvegarder la base de test, la jeter, repartir d'un
# projet Supabase vide, restaurer, et vérifier que rien ne manque.
# Aucune donnée réelle, aucun secret. DÉTRUIT la base Supabase locale.
set -euo pipefail
[ "${CI:-}" = true ] || { echo "Cet essai détruit la base locale : il ne se lance que dans la CI."; exit 1; }

ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RACINE="$(cd "$ICI/../.." && pwd)"
export PGCLIENTENCODING=UTF8
essai="$(mktemp -d)"
trap 'rm -rf "$essai"' EXIT

erreur() { echo "::error::$1"; exit 1; }
titre() { echo; echo "=== $1"; }
inventaire() { psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -At -f "$ICI/inventaire.sql" | LC_ALL=C sort; }
# Adresses et clés de la base locale.
reglages() {
  eval "$(supabase status -o env --workdir "$1" 2> /dev/null)"
  export DB_URL SUPABASE_URL="$API_URL" SUPABASE_SECRET_KEY="${SECRET_KEY:-$SERVICE_ROLE_KEY}" SUPABASE_ANON_KEY="$ANON_KEY"
}
# Une commande qui doit échouer, avec le message attendu.
refuse() {
  local quoi="$1" attendu="$2"
  shift 2
  if "$@" > "$essai/refus.txt" 2>&1; then erreur "Accepté à tort : $quoi"; fi
  grep -q "$attendu" "$essai/refus.txt" || { sed 's/::error:://g' "$essai/refus.txt"; erreur "Refusé, mais pas pour la bonne raison : $quoi"; }
  echo "ok   refusé : $quoi"
}

titre "Base de départ"
reglages "$RACINE"
node "$ICI/essai.mjs" preparer "$essai/temoin.json"
inventaire > "$essai/avant.txt"
echo "$(grep -cE '^table [^|]+ \| [1-9]' "$essai/avant.txt") tables remplies"
# Un essai sur une base vide ne prouverait rien : les tests viennent de la remplir.
for t in auth.users storage.objects public.profiles public.entreprises public.clients public.factures public.paiements_clients public.tournees_precollecte public.collectes; do
  grep -qE "^table $t \| [1-9]" "$essai/avant.txt" || erreur "Base de départ trop vide : aucune ligne dans $t."
done

titre "Sauvegarde, comme chaque nuit"
age-keygen -o "$essai/cle.txt" 2> /dev/null
age-keygen -o "$essai/autre-cle.txt" 2> /dev/null
# Faux « gh » : un dossier tient lieu de dépôt privé. Il contient déjà 420 nuits.
mkdir -p "$essai/bin" "$essai/depot"
cat > "$essai/bin/gh" <<'GH'
#!/usr/bin/env bash
case "$1 $2" in
  "release view") ls "$DEPOT" ;;
  "release upload") cp "$4" "$DEPOT/" ;;
  "release download") mkdir -p "$7" && cp "$DEPOT/$5" "$7/" ;;
  "release delete-asset") rm "$DEPOT/$4" ;;
  *) echo "gh : commande imprévue : $*" >&2; exit 1 ;;
esac
GH
chmod +x "$essai/bin/gh"
nom() { date -u -d "$1" +myklintown-%Y-%m-%d-0230.tar.gz.age; }
for j in $(seq 1 420); do : > "$essai/depot/$(nom "-$j days")"; done
export DEPOT="$essai/depot"
env PATH="$essai/bin:$PATH" GH_REPO=essai/essai CLE_AGE="$(age-keygen -y "$essai/cle.txt")" bash "$ICI/nuit.sh" > "$essai/nuit.txt" ||
  { cat "$essai/nuit.txt"; erreur "La sauvegarde a échoué."; }
grep -v '^Retirée' "$essai/nuit.txt"
archive="$(find "$DEPOT" -size +0 -name '*.age')"
[ -s "$archive" ] || erreur "Aucune archive rangée."
mois="$(date -u -d "$(date -u +%Y-%m-01) -5 months" +%Y-%m)"
[ -e "$DEPOT/$(nom "-29 days")" ] && [ -e "$DEPOT/$(nom "$mois-01")" ] || erreur "Une archive à garder a été retirée."
[ ! -e "$DEPOT/$(nom "$mois-02")" ] && [ "$(find "$DEPOT" -type f | wc -l)" -le 42 ] || erreur "Les anciennes archives n'ont pas été retirées."
echo "ok   30 dernières nuits gardées, et une par mois sur un an"
# Sans la clé privée, l'archive ne dit rien.
if grep -qa "CREATE TABLE\|exemple.test" "$archive"; then erreur "L'archive se lit sans la clé."; fi
echo "ok   l'archive est illisible sans la clé"

titre "Projet neuf et vide"
supabase stop --no-backup --workdir "$RACINE" > /dev/null
mkdir -p "$essai/neuf/supabase"
cp "$RACINE/supabase/config.toml" "$essai/neuf/supabase/"
supabase start --workdir "$essai/neuf" -x studio,postgres-meta,imgproxy,edge-runtime,logflare,vector > "$essai/neuf.txt" 2>&1 || { tail -30 "$essai/neuf.txt"; erreur "Le projet neuf n'a pas démarré."; }
reglages "$essai/neuf"
# Comme les projets que Supabase crée désormais : aucune table ouverte d'office.
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -c "
  alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
  alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role;
  alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;"
echo "ok"

titre "Restauration, coupée en route puis reprise"
refuse "une mauvaise clé privée" "Archive illisible" bash "$ICI/restaurer.sh" "$archive" "$essai/autre-cle.txt"
refuse "un stockage injoignable (coupure)" "non renvoyé" env SUPABASE_SECRET_KEY=fausse bash "$ICI/restaurer.sh" "$archive" "$essai/cle.txt"
bash "$ICI/restaurer.sh" "$archive" "$essai/cle.txt"

titre "Contrôles indépendants du script"
inventaire > "$essai/apres.txt"
diff "$essai/avant.txt" "$essai/apres.txt" || erreur "La base restaurée n'est pas celle de départ."
echo "ok   base identique : $(wc -l < "$essai/apres.txt") lignes d'inventaire"
node "$ICI/essai.mjs" controler "$essai/temoin.json"
refuse "une base qui sert déjà" "pas vide" bash "$ICI/restaurer.sh" "$archive" "$essai/cle.txt"
