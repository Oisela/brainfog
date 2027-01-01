#!/usr/bin/env bash
# The checks of .github/workflows/ci.yml in one command, for builders that cannot wait for the runners
# (cloud sandboxes at night, docs/ABLAUF.md "Cloud-Bauer"). Keep it in step with ci.yml.
#   scripts/bau/pruefe-alles.sh             everything ci.yml runs on Linux (the UI part needs Xvfb)
#   scripts/bau/pruefe-alles.sh --ohne-ui   skips debug app build, sandbox self-test and UI geometry; not enough for a PR
set -euo pipefail
# One full check at a time on this machine (PS1): two sessions testing in parallel overload the PC. flock
# holds the lock itself and -o keeps it from the script, so a left-over Xvfb never blocks the next session;
# after an hour of waiting it gives up (exit 75).
if [ -z "${PRUEFE_ALLES_SCHLOSS:-}" ]; then
  export PRUEFE_ALLES_SCHLOSS=1
  exec flock -o -w 3600 -E 75 "${XDG_RUNTIME_DIR:-/tmp}/lern-pruefe-alles.lock" "$0" "$@"
fi
. "$(dirname "${BASH_SOURCE[0]}")/schonen.sh"
cd "$(dirname "$0")/../.."
schritt() { echo; echo "== $*"; }

schritt "Kern: fmt, clippy, test"
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
cargo test --all
cargo clippy --all-targets --features lern-core/ts -- -D warnings
scripts/typen.sh
[ -z "$(git status --porcelain -- typen/)" ] || { git status --porcelain -- typen/; echo "typen/ ist veraltet (scripts/typen.sh ausführen und committen)"; exit 1; }

schritt "CSS-Wächter"
scripts/ui-pruefe.test.sh
scripts/ui-pruefe.sh

schritt "App: build, test, clippy"
(
  cd app
  npm ci
  npm run build
  npm test -- --maxWorkers=2
  cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
  cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
  cargo test --locked --manifest-path src-tauri/Cargo.toml
  cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets --features abo-motor -- -D warnings
  cargo test --locked --manifest-path src-tauri/Cargo.toml --features abo-motor
)

schritt "KaTeX"
(cd scripts/katex && npm ci && npm test && node pruefe-katex.mjs ../../docs/beispiel/vault)

schritt "Didaktik-Canaries & Prüfstand"
scripts/didaktik-canaries.sh --selbsttest
scripts/didaktik-canaries.sh

if [ "${1:-}" = "--ohne-ui" ]; then
  echo; echo "Grün OHNE App-Bau, Sandbox-Selbsttest und UI-Geometrie. Für einen PR reicht das nicht."
  exit 0
fi
{
  schritt "App bauen, Sandbox-Selbsttest, UI-Geometrie"
  (cd app && npx tauri build --debug --no-bundle -- --locked)
  ziel=$(cargo metadata --manifest-path app/src-tauri/Cargo.toml --format-version 1 --no-deps | python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])')
  code=0
  scripts/sandbox-selbsttest.sh "$ziel/debug/lern-app" sandbox-nachweis.json || true
  node scripts/sandbox-bekannt.mjs sandbox-nachweis.json linux || code=$?
  [ "$code" -eq 0 ] || [ "$code" -eq 10 ]
  command -v tauri-driver >/dev/null || cargo install tauri-driver --locked
  node --test scripts/ui-geometrie.test.mjs scripts/latest-json.test.mjs
  scripts/ui-bilder.sh --selbsttest --app "$ziel/debug/lern-app"
  scripts/ui-bilder.sh --geometrie --app "$ziel/debug/lern-app"
}
echo; echo "Alles grün."
