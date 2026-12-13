#!/usr/bin/env bash
# Blocks a PR whose title, text, commit messages or added lines contain a word of the private word
# list (names and other personal words; it is never in the repo, only the secret WORTLISTE, one word
# per line). Case-insensitive, at the start of a word, so a listed name also catches its genitive. Prints only file and line, never the word itself.
#   WORTLISTE="$(cat liste)" PR_TITEL=… PR_TEXT=… scripts/namen-pruefen.sh <base-sha> <head-sha>
#   WORTLISTE="$(cat liste)" scripts/namen-pruefen.sh --alles [ref]
set -euo pipefail
[ -n "${WORTLISTE:-}" ] || { echo "::error::Secret WORTLISTE fehlt (Repo › Settings › Secrets › Actions)"; exit 1; }
liste=$(mktemp)
trap 'rm -f "$liste"' EXIT
printf '%s\n' "$WORTLISTE" | sed -e 's/\r$//' -e '/^[[:space:]]*$/d' -e '/^#/d' >"$liste"
# The words as one extended regex, each at the start of a word.
muster="(^|[^A-Za-z0-9])($(sed 's/[][\.*^$+?(){}|/]/\\&/g' "$liste" | paste -sd'|'))"
funde=0
melde() { echo "::error::Gelistetes Wort in $1"; funde=$((funde + 1)); }
if [ "${1:-}" = "--alles" ]; then
  leer="$(git hash-object -t tree /dev/null)"
  diff_args=("$leer")
  [ -n "${2:-}" ] && diff_args+=("$2")
else
  basis="$1" kopf="$2"
  printf '%s\n%s\n' "${PR_TITEL:-}" "${PR_TEXT:-}" | grep -iE "$muster" >/dev/null && melde "Titel oder Text des PR"
  git log --format='%H %B' "$basis..$kopf" | grep -iE "$muster" >/dev/null && melde "einer Commit-Nachricht"
  diff_args=("$basis...$kopf")
fi
# Added lines with their file: "+++ b/<file>" headers, then "+" lines; names of added files count too.
while IFS= read -r ort; do melde "$ort"; done < <(
  git diff --unified=0 --no-color "${diff_args[@]}" | awk -v liste="$liste" '
    BEGIN { while ((getline w < liste) > 0) woerter[tolower(w)] = 1 }
    /^\+\+\+ / { datei = substr($0, 7); zeile = 0; pruefe(datei, datei); next }
    /^@@/ { split($3, t, ","); zeile = substr(t[1], 2) - 1; next }
    /^\+/ { zeile++; pruefe(substr($0, 2), datei ":" zeile); next }
    function pruefe(text, ort,   n, i, w, teile) {
      n = split(tolower(text), teile, /[^A-Za-z0-9äöüßÄÖÜ]+/)
      for (i = 1; i <= n; i++) for (w in woerter) if (index(teile[i], w) == 1) { print ort; return }
    }')
[ "$funde" -eq 0 ] || { echo "$funde Fundstelle(n). Persönliches gehört in „Build Anything“, nicht in den Code."; exit 1; }
echo "Keine gelisteten Wörter."
