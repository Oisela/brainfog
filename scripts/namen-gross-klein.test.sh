#!/usr/bin/env bash
# Self-test for scripts/namen-gross-klein.sh in a throwaway git repo.
set -euo pipefail

SKRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/namen-gross-klein.sh"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
cd "$TMP_DIR"
git init -q .

mkdir -p a b
touch a/zettel.css a/zettel.test.tsx a/Zettel.tsx b/zettel.ts
git add .
"$SKRIPT" "$TMP_DIR" >/dev/null || { echo "FEHLER 1: sauberer Stand gemeldet"; exit 1; }

touch a/zettel.ts
git add .
if "$SKRIPT" "$TMP_DIR" >/dev/null; then echo "FEHLER 2: Zettel.tsx/zettel.ts nicht erkannt"; exit 1; fi

git rm -q -f a/zettel.ts
touch b/Zettel.js
git add .
if "$SKRIPT" "$TMP_DIR" >/dev/null; then echo "FEHLER 3: zettel.ts/Zettel.js nicht erkannt"; exit 1; fi

git rm -q -f b/Zettel.js
touch a/Zettel.test.tsx a/ZETTEL.css
git add .
"$SKRIPT" "$TMP_DIR" >/dev/null || { echo "FEHLER 4: CSS oder Testdateien gemeldet"; exit 1; }

echo "namen-gross-klein: Selbsttest grün."
