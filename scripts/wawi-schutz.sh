#!/usr/bin/env bash
# Schutz-Skript Warenwirtschaft (#682, PR 0)
#
# Prüft den Unterschied des aktuellen Stands (Commits des Branches, dazu nicht eingecheckte und neue Dateien)
# gegen main und bricht mit Fehler ab, wenn ein Warenwirtschafts-PR den Gasshop, die Fahrer-App, SER oder
# die Schreibwege nach Lexware berührt. Regeln: docs/warenwirtschaft/HANDOFF-682.md, Abschnitt 3.
#
# Aufruf:   scripts/wawi-schutz.sh
# Optionen über Umgebungsvariablen:
#   WAWI_BASIS="main"              Vergleichsstand (Standard: main)
#   WAWI_AUSNAHME="pfad1 pfad2"    von Klaus freigegebene Ausnahmen (Pfade oder Muster wie src/services/fahrerTouren.js),
#                                  Begründung gehört in den PR-Text
# Ergebnis: Exit 0 = in Ordnung, Exit 1 = Verstoß, Exit 2 = Aufruf- oder Git-Fehler.
# Das Skript liest nur, es ändert nichts.

set -uo pipefail
shopt -s extglob

ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "wawi-schutz: kein Git-Repo" >&2; exit 2; }
cd "$ROOT" || exit 2

BASIS_REF="${WAWI_BASIS:-main}"
git rev-parse --verify --quiet "$BASIS_REF^{commit}" >/dev/null || { echo "wawi-schutz: Vergleichsstand '$BASIS_REF' nicht gefunden" >&2; exit 2; }
BASIS=$(git merge-base "$BASIS_REF" HEAD) || { echo "wawi-schutz: kein gemeinsamer Stand mit '$BASIS_REF'" >&2; exit 2; }

read -r -a AUSNAHMEN <<< "${WAWI_AUSNAHME:-}"

# Geschützte Dateien (Abschnitt 3.3). Muster im Format von bash-case.
GESCHUETZT=(
  'src/routes/api/finance/shopClient.js'
  'src/routes/api/finance/orders.js'
  'src/routes/api/finance/recurring.js'
  'src/routes/api/finance/delivery-rhythm.js'
  'src/routes/api/finance/products.js'
  'src/routes/api/finance/customers.js'
  'src/routes/api/finance/price-tool.js'
  'src/routes/api/finance/news.js'
  'src/routes/api/finance/info-mail.js'
  'src/routes/internal/artikel.js'
  'src/routes/api/fahrer/*'
  'src/services/fahrer*.js'
  'src/services/ser*.js'
  'src/utils/ser*.js'
  'src/services/lexware.js'
  'src/services/lexwareAnlage.js'
  'src/routes/api/content/shop-*.js'
)

passt() { # passt <pfad> <muster...>
  local pfad=$1; shift
  local m
  for m in "$@"; do
    # shellcheck disable=SC2254
    case "$pfad" in $m) return 0 ;; esac
  done
  return 1
}
ist_ausnahme() { [ ${#AUSNAHMEN[@]} -gt 0 ] && passt "$1" "${AUSNAHMEN[@]}"; }

VERSTOESSE=()
verstoss() { VERSTOESSE+=("$1"); }
AUSGENOMMEN=()

# Geänderte Dateien: Commits seit der Basis + Arbeitsstand (git diff gegen die Basis) + neue, nicht eingecheckte Dateien.
# Format: <Status>\t<Pfad> (bei Umbenennung beide Pfade einzeln).
AENDERUNGEN=$(
  git diff --name-status --no-renames "$BASIS" -- 2>/dev/null
  git ls-files --others --exclude-standard | sed 's/^/A\t/'
)
DATEIEN=$(printf '%s\n' "$AENDERUNGEN" | cut -f2- | sed '/^$/d' | LC_ALL=C sort -u)

# 1) Geschützte Dateien
while IFS= read -r f; do
  [ -z "$f" ] && continue
  if passt "$f" "${GESCHUETZT[@]}"; then
    if ist_ausnahme "$f"; then AUSGENOMMEN+=("$f"); else verstoss "geschützte Datei geändert: $f"; fi
  fi
done <<< "$DATEIEN"

# Hinzugefügte Zeilen einer Datei (gegen die Basis; neue Dateien ganz)
zeilen_neu() {
  local f=$1
  if git cat-file -e "$BASIS:$f" 2>/dev/null; then
    git diff -U0 "$BASIS" -- "$f" | grep -E '^\+' | grep -vE '^\+\+\+ ' | sed 's/^+//'
  elif [ -f "$f" ]; then
    cat -- "$f"
  fi
}

# 2) Verbotene Aufrufe in hinzugefügten Zeilen unter src/
VERBOTEN_SRC=(
  "require\\(['\"]pg['\"]\\)"
  'gasPool'
  'createArticle\('
  'updateArticle\('
  'shopFetch\([^)]*method[[:space:]]*:'
)
while IFS= read -r f; do
  case "$f" in src/*) ;; *) continue ;; esac
  [ -f "$f" ] || continue
  ist_ausnahme "$f" && continue
  neu=$(zeilen_neu "$f")
  [ -z "$neu" ] && continue
  for muster in "${VERBOTEN_SRC[@]}"; do
    treffer=$(printf '%s\n' "$neu" | grep -nE -- "$muster" | head -3)
    [ -n "$treffer" ] && verstoss "verbotener Aufruf in $f ($muster): $(printf '%s' "$treffer" | tr '\n' ' ' | cut -c1-200)"
  done
  # shopFetch mit Optionen über mehrere Zeilen: schreibende Methode in einer Datei, die shopFetch benutzt
  if grep -q 'shopFetch' -- "$f"; then
    treffer=$(printf '%s\n' "$neu" | grep -nEi "method[[:space:]]*:[[:space:]]*['\"\`](POST|PUT|PATCH|DELETE)" | head -3)
    [ -n "$treffer" ] && verstoss "schreibender Shop-Aufruf in $f: $(printf '%s' "$treffer" | tr '\n' ' ' | cut -c1-200)"
  fi
done <<< "$DATEIEN"

# 3) Migrationen: neue Dateien nur additiv, vorhandene nie ändern
VERBOTEN_SQL=(
  '\bDROP[[:space:]]'
  '\bRENAME[[:space:]]'
  '\bMODIFY[[:space:]]'
  '\bDELETE[[:space:]]+FROM\b'
  '\bALTER[[:space:]]+TABLE[[:space:]]+`?fahrer_'
  '\bREFERENCES[[:space:]]+`?(fahrer_|gas_artikel\b)'
)
while IFS=$'\t' read -r status f; do
  case "$f" in migration_*.sql) ;; *) continue ;; esac
  ist_ausnahme "$f" && continue
  if [ "$status" != "A" ]; then
    verstoss "vorhandene Migration geändert oder gelöscht ($status): $f"
    continue
  fi
  [ -f "$f" ] || continue
  # SQL-Kommentare (-- …) entfernen, damit "ändert und löscht nichts" im Kopf nicht anschlägt
  sql=$(sed -e 's/--.*$//' -- "$f")
  for muster in "${VERBOTEN_SQL[@]}"; do
    treffer=$(printf '%s\n' "$sql" | grep -nEi -- "$muster" | head -3)
    [ -n "$treffer" ] && verstoss "nicht additive Migration $f ($muster): $(printf '%s' "$treffer" | tr '\n' ' ' | cut -c1-200)"
  done
done <<< "$AENDERUNGEN"

# Ergebnis
ANZAHL=$(printf '%s\n' "$DATEIEN" | sed '/^$/d' | wc -l | tr -d ' ')
echo "wawi-schutz: Vergleich gegen $BASIS_REF ($(git rev-parse --short "$BASIS")), $ANZAHL geänderte Dateien"
if [ ${#AUSGENOMMEN[@]} -gt 0 ]; then
  echo "Freigegebene Ausnahmen (WAWI_AUSNAHME):"
  printf '  - %s\n' "${AUSGENOMMEN[@]}"
fi
if [ ${#VERSTOESSE[@]} -gt 0 ]; then
  echo "FEHLER: ${#VERSTOESSE[@]} Verstoß/Verstöße gegen die Schutzregeln (HANDOFF-682, Abschnitt 3):"
  printf '  - %s\n' "${VERSTOESSE[@]}"
  exit 1
fi
echo "OK: keine geschützte Datei, kein verbotener Aufruf, nur additive Migrationen."
exit 0
