#!/usr/bin/env bash
# Prüfpunkt 0.8.5 (docs/format/lernstand.md, "Prüfpunkt"): compares the FSRS prediction for the
# start of a task (wb_ansatz) with the old 45 days, as Brier scores and counts. Reads only the
# logs of the vault and writes nothing. Meant for about 50 reviews; the result goes to the user.
#   scripts/pruefpunkt-fsrs.sh <vault>
set -euo pipefail
vault="$(cd "${1:?Pfad zum Vault fehlt}" && pwd)"
cd "$(dirname "$0")/.."
cargo run --quiet -p lern-cli -- pruefpunkt-fsrs --vault "$vault"
