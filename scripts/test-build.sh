#!/usr/bin/env bash
# Builds a test AppImage of the app from a branch (default: origin/main) in its own worktree.
# Linux counterpart of test-build.ps1.
# Testing now runs in developer mode on a test vault that stays: scripts/test-umgebung.sh. This
# script is only for the rare finished build.
#   bash scripts/test-build.sh [ref] [merge-branch ...]
# Additional branches are merged only locally for the test (never pushed), e.g. still open fix PRs.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/bau/schonen.sh"

ref=${1:-origin/main}
shift || true
skripte=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$skripte")
wt="$(dirname "$repo")/lp-test"
CARGO_TARGET_DIR="$(dirname "$repo")/.cargo-target"
export CARGO_TARGET_DIR

git -C "$repo" fetch -q origin
if [ ! -d "$wt" ]; then
  git -C "$repo" worktree add -q --detach "$wt" "$ref" \
    || { echo "Arbeitskopie auf $ref laesst sich nicht anlegen (Tippfehler im Ref?)." >&2; exit 1; }
fi
# Without this check a typo in the ref would silently build the previous state.
git -C "$wt" checkout -q --detach "$ref" || { echo "$ref laesst sich nicht auschecken (Tippfehler im Ref?)." >&2; exit 1; }
for m in "$@"; do
  if ! git -C "$wt" -c user.name="test-build" -c user.email="test@local" merge -q --no-edit "$m"; then
    git -C "$wt" merge --abort
    echo "Merge von $m hat Konflikte, Test-Build abgebrochen." >&2
    exit 1
  fi
done

echo "Baue $ref ($(git -C "$wt" rev-parse --short HEAD)) ..."
cd "$wt/app"
npm ci
node "$wt/scripts/lern-mcp-bauen.mjs"
# The test build is no publication, so it keeps the subscription tutor (docs/plan/app-tutor.md, step 8).
npm run tauri build -- --features abo-motor --bundles appimage --config src-tauri/tauri.auslieferung.json -- --locked

appimage=$(find "$CARGO_TARGET_DIR/release/bundle/appimage" -maxdepth 1 -name "*.AppImage" -printf "%T@ %p\n" 2>/dev/null | sort -nr | head -n 1 | cut -d" " -f2-)
[ -n "$appimage" ] || { echo "Kein AppImage gefunden." >&2; exit 1; }
echo
echo "Fertig: $appimage"
