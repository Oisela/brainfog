#!/usr/bin/env bash
# Fails when two tracked script modules in the same folder differ only in upper/lower case once
# the extension is dropped (e.g. Zettel.tsx and zettel.ts): an import without extension names both. Windows and macOS ignore case, so an
# import of "./Zettel" can land on zettel.ts there: Linux builds green, the Windows release breaks
# (WZ1, 0.8.17). Usage: namen-gross-klein.sh [folder]; default is the repo, reads `git ls-files`.
set -euo pipefail

ORT="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
cd "$ORT"

# Only extensions an import may leave out; CSS is always imported with its extension, and test
# files are never imported. key = lowercased path without the extension; more than one spelling fails.
git ls-files | awk '
  !/\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/ { next }
  /\.test\.[^.\/]*$/ { next }
  {
    stamm = $0
    sub(/\.[^.\/]*$/, "", stamm)
    k = tolower(stamm)
    if (!((k, stamm) in gesehen)) {
      gesehen[k, stamm] = 1
      anzahl[k]++
    }
    dateien[k] = dateien[k] "  " $0 "\n"
  }
  END {
    fehler = 0
    for (k in anzahl) if (anzahl[k] > 1) {
      printf "Nur Groß-/Kleinschreibung verschieden (bricht den Windows-Bau):\n%s", dateien[k]
      fehler = 1
    }
    if (fehler) {
      print "Eine der Dateien umbenennen (z. B. zettel.ts -> zettel.api.ts)."
      exit 1
    }
  }'
echo "Namen: keine Dateien, die sich nur in Groß-/Kleinschreibung unterscheiden."
