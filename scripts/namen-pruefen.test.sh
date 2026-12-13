#!/usr/bin/env bash
# Self-test for scripts/namen-pruefen.sh in a throwaway git repo.
set -euo pipefail

SKRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/namen-pruefen.sh"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
cd "$TMP_DIR"
git init -q .
git config user.email "test@example.com"
git config user.name "Test"

LISTE=$'Geheimname\nPrivatpfad'

printf 'Hallo Welt\n' >sauber.txt
git add sauber.txt
git commit -q -m "Basis"
BASIS="$(git rev-parse HEAD)"

# 1. --alles on clean repo passes.
WORTLISTE="$LISTE" "$SKRIPT" --alles >/dev/null || { echo "FEHLER 1: sauberer Stand gemeldet"; exit 1; }

# 2. --alles catches a listed word (case-insensitive + genitive) and never prints the word itself.
printf 'Zeile 1\nHier steht geheimnames Text\n' >fund.txt
git add fund.txt
git commit -q -m "Mit Fund"
KOPF="$(git rev-parse HEAD)"

AUSGABE="$(WORTLISTE="$LISTE" "$SKRIPT" --alles 2>&1 || true)"
printf '%s\n' "$AUSGABE" | grep -q "fund.txt:2" || { echo "FEHLER 2a: fund.txt:2 nicht gemeldet ($AUSGABE)"; exit 1; }
if printf '%s\n' "$AUSGABE" | grep -qi "geheimname"; then echo "FEHLER 2b: gelistetes Wort ausgegeben"; exit 1; fi
if WORTLISTE="$LISTE" "$SKRIPT" --alles >/dev/null 2>&1; then echo "FEHLER 2c: --alles gab 0 zurück"; exit 1; fi

# 3. PR diff mode catches added lines.
AUSGABE_PR="$(WORTLISTE="$LISTE" "$SKRIPT" "$BASIS" "$KOPF" 2>&1 || true)"
printf '%s\n' "$AUSGABE_PR" | grep -q "fund.txt:2" || { echo "FEHLER 3: PR-Modus fand fund.txt:2 nicht ($AUSGABE_PR)"; exit 1; }

# 4. --alles catches a listed word in a filename too.
git rm -q -f fund.txt
printf 'harmlos\n' >privatpfad-notiz.txt
git add privatpfad-notiz.txt
git commit -q -m "Dateiname"
AUSGABE_NAME="$(WORTLISTE="$LISTE" "$SKRIPT" --alles 2>&1 || true)"
printf '%s\n' "$AUSGABE_NAME" | grep -q "privatpfad-notiz.txt" || { echo "FEHLER 4: Dateiname nicht gemeldet ($AUSGABE_NAME)"; exit 1; }

# 5. Removing the offending file makes --alles green again.
git rm -q -f privatpfad-notiz.txt
git commit -q -m "Bereinigt"
WORTLISTE="$LISTE" "$SKRIPT" --alles >/dev/null || { echo "FEHLER 5: bereinigter Stand noch gemeldet"; exit 1; }

echo "namen-pruefen: Selbsttest grün."
