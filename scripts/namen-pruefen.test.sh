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

# 4. --alles catches a listed word in a filename (and content) without leaking the listed words.
git rm -q -f fund.txt
printf 'harmlos\nHier steht geheimnames Text\n' >privatpfad-notiz.txt
git add privatpfad-notiz.txt
git commit -q -m "Dateiname"
if AUSGABE_NAME="$(WORTLISTE="$LISTE" "$SKRIPT" --alles 2>&1)"; then
  echo "FEHLER 4a: Dateiname gab 0 zurück"; exit 1
fi
printf '%s\n' "$AUSGABE_NAME" | grep -q "einem Dateinamen" || { echo "FEHLER 4b: Dateiname nicht gemeldet ($AUSGABE_NAME)"; exit 1; }
if printf '%s\n' "$AUSGABE_NAME" | grep -qiE "privatpfad|geheimname"; then
  echo "FEHLER 4c: gelistetes Wort ausgegeben ($AUSGABE_NAME)"; exit 1
fi

# 5. Removing the offending file makes --alles green again.
git rm -q -f privatpfad-notiz.txt
git commit -q -m "Bereinigt"
SAUBER="$(git rev-parse HEAD)"
WORTLISTE="$LISTE" "$SKRIPT" --alles >/dev/null || { echo "FEHLER 5: bereinigter Stand noch gemeldet"; exit 1; }

# 6. Empty file with listed word in filename is caught in both --alles and PR diff mode without leaking.
: >privatpfad-leer.txt
git add privatpfad-leer.txt
git commit -q -m "Leere Datei"
LEER_KOPF="$(git rev-parse HEAD)"
if AUSGABE_LEER="$(WORTLISTE="$LISTE" "$SKRIPT" --alles 2>&1)"; then
  echo "FEHLER 6a: leere Datei in --alles gab 0 zurück"; exit 1
fi
if printf '%s\n' "$AUSGABE_LEER" | grep -qi "privatpfad"; then
  echo "FEHLER 6b: gelistetes Wort bei leerer Datei ausgegeben ($AUSGABE_LEER)"; exit 1
fi
if AUSGABE_LEER_PR="$(WORTLISTE="$LISTE" "$SKRIPT" "$SAUBER" "$LEER_KOPF" 2>&1)"; then
  echo "FEHLER 6c: leere Datei im PR-Modus gab 0 zurück"; exit 1
fi
if printf '%s\n' "$AUSGABE_LEER_PR" | grep -qi "privatpfad"; then
  echo "FEHLER 6d: gelistetes Wort im PR-Modus ausgegeben ($AUSGABE_LEER_PR)"; exit 1
fi

# 7. Invalid git refs fail with non-zero status.
if WORTLISTE="$LISTE" "$SKRIPT" --alles gibt-es-nicht >/dev/null 2>&1; then
  echo "FEHLER 7a: ungültiger Verweis in --alles gab 0 zurück"; exit 1
fi
if WORTLISTE="$LISTE" "$SKRIPT" gibt-es-nicht "$LEER_KOPF" >/dev/null 2>&1; then
  echo "FEHLER 7b: ungültiger Verweis im PR-Modus gab 0 zurück"; exit 1
fi

# 8. German umlauts fold case-insensitively even under LC_ALL=C (content, filename, PR title).
git rm -q -f privatpfad-leer.txt
printf 'Hier steht ärgers Text\n' >umlaut.txt
git add umlaut.txt
git commit -q -m "Umlaut"
UMLAUT_KOPF="$(git rev-parse HEAD)"
if LC_ALL=C WORTLISTE="Ärger" "$SKRIPT" --alles >/dev/null 2>&1; then
  echo "FEHLER 8a: Umlaut-Treffer unter LC_ALL=C nicht erkannt"; exit 1
fi
if LC_ALL=C WORTLISTE="Übung" PR_TITEL="über die übungen" "$SKRIPT" "$SAUBER" "$UMLAUT_KOPF" >/dev/null 2>&1; then
  echo "FEHLER 8b: Umlaut-Treffer im PR-Titel unter LC_ALL=C nicht erkannt"; exit 1
fi

# 9. Comment-only word list fails closed.
if WORTLISTE=$'# nur kommentar\n  \n' "$SKRIPT" --alles >/dev/null 2>&1; then
  echo "FEHLER 9: leere Wortliste gab 0 zurück"; exit 1
fi

# 10. Large PR text (>100 KB) with listed word at start must not fail open via SIGPIPE.
GROSSER_TEXT="Geheimname am Anfang"$'\n'"$(printf '%0*d' 120000 0)"
if WORTLISTE="$LISTE" PR_TEXT="$GROSSER_TEXT" "$SKRIPT" "$SAUBER" "$UMLAUT_KOPF" >/dev/null 2>&1; then
  echo "FEHLER 10: Treffer in großem PR-Text (>100 KB) durch SIGPIPE übersehen"; exit 1
fi

# 11. Word list entries with surrounding whitespace or regex metacharacters still match literally.
if WORTLISTE="  Geheimname  " PR_TITEL="Geheimnames Hinweis" "$SKRIPT" "$SAUBER" "$UMLAUT_KOPF" >/dev/null 2>&1; then
  echo "FEHLER 11a: Wort mit Leerzeichen nicht erkannt"; exit 1
fi
if WORTLISTE="foo[bar" PR_TITEL="Hier steht foo[bar." "$SKRIPT" "$SAUBER" "$UMLAUT_KOPF" >/dev/null 2>&1; then
  echo "FEHLER 11b: Wort mit Regex-Metazeichen nicht erkannt"; exit 1
fi

# 12. Failing awk (exit 2) must fail closed instead of looking like "no match".
FAKE_BIN="$TMP_DIR/fake-bin"
mkdir -p "$FAKE_BIN"
printf '#!/bin/sh\nexit 2\n' >"$FAKE_BIN/awk"
chmod +x "$FAKE_BIN/awk"
if PATH="$FAKE_BIN:$PATH" WORTLISTE="$LISTE" PR_TITEL="harmlos" "$SKRIPT" "$SAUBER" "$UMLAUT_KOPF" >/dev/null 2>&1; then
  echo "FEHLER 12a: awk-Fehler im PR-Modus gab 0 zurück (fail-open)"; exit 1
fi
if PATH="$FAKE_BIN:$PATH" WORTLISTE="$LISTE" "$SKRIPT" --alles >/dev/null 2>&1; then
  echo "FEHLER 12b: awk-Fehler in --alles gab 0 zurück (fail-open)"; exit 1
fi

# 13. Unset or empty WORTLISTE fails closed.
if env -u WORTLISTE "$SKRIPT" --alles >/dev/null 2>&1; then
  echo "FEHLER 13a: fehlende WORTLISTE gab 0 zurück"; exit 1
fi
if WORTLISTE="" "$SKRIPT" --alles >/dev/null 2>&1; then
  echo "FEHLER 13b: leere WORTLISTE gab 0 zurück"; exit 1
fi

echo "namen-pruefen: Selbsttest grün."
