#!/usr/bin/env bash
# Blocks a PR whose title, text, commit messages, file paths or added lines contain a word of the
# private word list (names and other personal words; it is never in the repo, only the secret
# WORTLISTE, one word per line). Case-insensitive, at the start of a word, so a listed name also
# catches its genitive. Prints only safe locations, never a listed word or a matching path.
#   WORTLISTE="$(cat liste)" PR_TITEL=… PR_TEXT=… scripts/namen-pruefen.sh <base-sha> <head-sha>
#   WORTLISTE="$(cat liste)" scripts/namen-pruefen.sh --alles [ref]
set -euo pipefail
[ -n "${WORTLISTE:-}" ] || { echo "::error::Secret WORTLISTE fehlt (Repo › Settings › Secrets › Actions)"; exit 1; }
liste=$(mktemp)
trap 'rm -f "$liste"' EXIT
printf '%s\n' "$WORTLISTE" | sed -e 's/\r$//' -e '/^[[:space:]]*$/d' -e '/^#/d' >"$liste"
[ -s "$liste" ] || { echo "::error::Secret WORTLISTE enthält keine Wörter"; exit 1; }
funde=0
melde() { echo "::error::Gelistetes Wort in $1"; funde=$((funde + 1)); }
melde_zeilen() {
  [ -n "$1" ] || return 0
  while IFS= read -r ort; do melde "$ort"; done <<< "$1"
}
# Shared awk helper: loads word list and checks whether a text starts a word with a listed word.
# Explicit umlaut fold so matching stays case-insensitive even under LC_ALL=C or mawk.
awk_basis='
  function klein(s) {
    s = tolower(s)
    gsub(/Ä/, "ä", s); gsub(/Ö/, "ö", s); gsub(/Ü/, "ü", s)
    return s
  }
  BEGIN {
    while ((rc = (getline w < liste)) > 0) {
      sub(/^[[:space:]]+/, "", w); sub(/[[:space:]]+$/, "", w)
      w = klein(w)
      if (w != "") { woerter[w] = 1; anzahl++ }
    }
    if (rc < 0) { fehler = 1; exit 2 }
    close(liste)
    if (anzahl == 0) { fehler = 1; exit 2 }
  }
  function trifft(text,   t, n, i, w, teile) {
    t = klein(text)
    n = split(t, teile, /[^A-Za-z0-9äöüß]+/)
    for (w in woerter) {
      if (w ~ /[^A-Za-z0-9äöüß]/) {
        if (index(t, w) > 0) return 1
      } else {
        for (i = 1; i <= n; i++) if (index(teile[i], w) == 1) return 1
      }
    }
    return 0
  }
'
trifft_text() {
  # Read to EOF instead of exiting early: otherwise pipefail turns SIGPIPE on >64 KB inputs into fail-open.
  awk -v liste="$liste" "$awk_basis"'
    !ok && trifft($0) { ok = 1 }
    END { if (fehler) exit 2; exit (ok ? 0 : 1) }'
}
pruefe_text() {
  local ort="$1" text="$2" rc=0
  printf '%s\n' "$text" | trifft_text || rc=$?
  case "$rc" in
    0) melde "$ort" ;;
    1) ;;
    *) echo "::error::Namensprüfung fehlgeschlagen (Exit $rc) in $ort"; exit 1 ;;
  esac
}
if [ "${1:-}" = "--alles" ]; then
  ref="${2:-HEAD}"
  leer="$(git hash-object -t tree /dev/null)"
  pfad_cmd=(git -c core.quotepath=false ls-tree -r --name-only "$ref")
  diff_args=("$leer" "$ref")
else
  basis="$1" kopf="$2"
  pruefe_text "Titel oder Text des PR" "${PR_TITEL:-}"$'\n'"${PR_TEXT:-}"
  nachrichten="$(git log --format='%H %B' "$basis..$kopf")"
  pruefe_text "einer Commit-Nachricht" "$nachrichten"
  pfad_cmd=(git -c core.quotepath=false diff --name-only --diff-filter=d "$basis...$kopf")
  diff_args=("$basis...$kopf")
fi
# Check all affected paths directly from git so empty and binary files are covered too.
pfad_funde="$("${pfad_cmd[@]}" | awk -v liste="$liste" "$awk_basis"'
  { if (trifft($0)) print "einem Dateinamen" }
  END { if (fehler) exit 2 }')"
melde_zeilen "$pfad_funde"
# Check added lines; hide the path if the path itself matches a listed word.
diff_funde="$(git -c core.quotepath=false diff --unified=0 --no-color "${diff_args[@]}" | awk -v liste="$liste" "$awk_basis"'
  /^\+\+\+ / { datei = substr($0, 7); anzeige = trifft(datei) ? "(Dateiname verborgen)" : datei; zeile = 0; next }
  /^@@/ { split($3, t, ","); zeile = substr(t[1], 2) - 1; next }
  /^\+/ { zeile++; if (trifft(substr($0, 2))) print anzeige ":" zeile; next }
  END { if (fehler) exit 2 }')"
melde_zeilen "$diff_funde"
[ "$funde" -eq 0 ] || { echo "$funde Fundstelle(n). Persönliches gehört in „Build Anything“, nicht in den Code."; exit 1; }
echo "Keine gelisteten Wörter."
