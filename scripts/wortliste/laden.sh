#!/usr/bin/env bash
# Lädt die Wortlisten des Schreib-Coachs (0.8.30) von fester Adresse, prüft die SHA-256
# und baut daraus die Suchdatei `wortliste.fst`. Die Listen kommen nicht ins Repo (CLAUDE.md).
# Stimmt eine Prüfsumme nicht, bricht das Skript ab.
#
#   scripts/wortliste/laden.sh            # Ergebnis im Cache (siehe ORDNER)
#   WORTLISTE_ORDNER=/pfad scripts/wortliste/laden.sh
#   scripts/wortliste/laden.sh --nach <ordner>   # zusätzlich wortliste.fst + QUELLEN.md dorthin
#                                                # (Release: app/src-tauri/binaries/wortliste)
#
# Der Cache liegt außerhalb von target/, damit `cargo clean` ihn nicht löscht und
# `cargo test` nie ins Netz muss (Tests bauen eine kleine Liste im Speicher).
set -euo pipefail

HIER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HIER/../.." && pwd)"
NACH=""
if [ "${1:-}" = --nach ] && [ -n "${2:-}" ]; then
  NACH="$2"
elif [ $# -gt 0 ]; then
  echo "Aufruf: $0 [--nach <ordner>]" >&2
  exit 2
fi
ORDNER="${WORTLISTE_ORDNER:-${XDG_CACHE_HOME:-$HOME/.cache}/plattform/wortliste}"
QUELLEN="$ORDNER/quellen"
mkdir -p "$QUELLEN"

DE=https://downloads.sourceforge.net/project/germandict/linux-separated-by-country
SCOWL=https://downloads.sourceforge.net/project/wordlist/SCOWL/2020.12.07/scowl-2020.12.07.tar.gz

laden() { # <url> <datei>
  local ziel="$QUELLEN/$2"
  if [ -f "$ziel" ] && grep " $2\$" "$HIER/sha256" | (cd "$QUELLEN" && sha256sum -c --status); then
    return
  fi
  echo "lade $2"
  curl -fsSL --retry 5 --retry-all-errors -C - -o "$ziel" "$1" || curl -fsSL --retry 5 -o "$ziel" "$1"
}

laden "$DE/de.dic" de.dic
laden "$DE/de_DE-only.dic" de_DE-only.dic
laden "$DE/de_AT-only.dic" de_AT-only.dic
laden "$SCOWL" scowl.tar.gz

if ! (cd "$QUELLEN" && sha256sum -c --quiet "$HIER/sha256"); then
  echo "Prüfsumme stimmt nicht: Abbruch. Dateien in $QUELLEN prüfen oder löschen." >&2
  exit 1
fi

# SCOWL Größe 60 (empfohlen für Rechtschreibprüfung): Wörter, Großgeschriebenes,
# Zusammenziehungen, amerikanisch und britisch. Namen und Abkürzungen nicht.
rm -rf "$QUELLEN/scowl"
mkdir -p "$QUELLEN/scowl"
tar -xzf "$QUELLEN/scowl.tar.gz" -C "$QUELLEN/scowl" --strip-components=1
EN=()
for art in english-words english-upper english-contractions american-words american-upper british-words british-upper; do
  for groesse in 10 20 35 40 50 55 60; do
    f="$QUELLEN/scowl/final/$art.$groesse"
    [ -f "$f" ] && EN+=("$f")
  done
done

cargo run --release --quiet --manifest-path "$REPO/Cargo.toml" -p lern-core --example wortliste -- \
  "$ORDNER/wortliste.fst" \
  "$QUELLEN/de.dic" "$QUELLEN/de_DE-only.dic" "$QUELLEN/de_AT-only.dic" "${EN[@]}"
cp "$HIER/QUELLEN.md" "$ORDNER/QUELLEN.md"
echo "fertig: $ORDNER/wortliste.fst"
if [ -n "$NACH" ]; then
  mkdir -p "$NACH"
  cp "$ORDNER/wortliste.fst" "$ORDNER/QUELLEN.md" "$NACH/"
  # The list is written privately (0600); in the AppImage every user must be able to read it.
  chmod 644 "$NACH/wortliste.fst" "$NACH/QUELLEN.md"
  echo "kopiert nach $NACH"
fi
