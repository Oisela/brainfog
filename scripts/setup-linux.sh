#!/usr/bin/env bash
# Sets up a Kubuntu/Ubuntu machine for the Lernplattform (Rust core + Tauri app) and checks that everything builds.
# Safe to run again: every step skips what is already there.
#   bash scripts/setup-linux.sh            # everything, including the app
#   bash scripts/setup-linux.sh --ohne-app # only core, CLI and MCP (no npm, no Tauri build)
set -euo pipefail

mitApp=1
[ "${1:-}" = "--ohne-app" ] && mitApp=0
cd "$(dirname "$0")/.."

echo "== Systempakete (Tauri 2, Sprache, Sandbox-Selbsttest, Schluesselbund)"
# xvfb: release gate without a display (scripts/sandbox-selbsttest.sh).
# libsecret-tools: `secret-tool` reads and clears keyring entries (KWallet or GNOME Keyring) by hand.
pakete=(build-essential curl wget file git pkg-config
  libwebkit2gtk-4.1-dev libxdo-dev libssl-dev
  libayatana-appindicator3-dev librsvg2-dev libasound2-dev
  xvfb libsecret-tools)
fehlend=()
for p in "${pakete[@]}"; do
  dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q "ok installed" || fehlend+=("$p")
done
# Only call sudo when something is missing: a rerun then works where sudo is unavailable
# (e.g. inside a Claude Code session, which runs with "no new privileges").
if [ "${#fehlend[@]}" -gt 0 ]; then
  echo "Fehlt: ${fehlend[*]}"
  sudo apt-get update
  sudo apt-get install -y "${fehlend[@]}"
else
  echo "Alle Systempakete sind schon da."
fi

# Vite 7 needs Node 20.19 or newer; Ubuntu 24.04 ships Node 18. CI builds with Node 22.
node_ok() {
  command -v node >/dev/null 2>&1 &&
    node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 20 || (a === 20 && b >= 19) ? 0 : 1)'
}
if ! node_ok; then
  echo "== Node.js 22 (NodeSource)"
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node_ok || { echo "Node ist zu alt ($(node -v)), gebraucht wird 20.19 oder neuer." >&2; exit 1; }

# Rust from rustup, not from apt: the apt version lags behind what the dependencies need.
# Load ~/.cargo/env first: a fresh shell has no ~/.cargo/bin on PATH yet, and the check below
# would otherwise rerun the installer every time.
# shellcheck disable=SC1091
[ -f "$HOME/.cargo/env" ] && source "$HOME/.cargo/env"
if ! command -v rustup >/dev/null 2>&1; then
  echo "== Rust (rustup)"
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
fi
# shellcheck disable=SC1091
[ -f "$HOME/.cargo/env" ] && source "$HOME/.cargo/env"
rustup toolchain install stable --profile minimal --component rustfmt,clippy
rustup default stable

echo "== Kern, CLI und MCP bauen und testen"
cargo build --all --locked
cargo test --all --locked

if [ "$mitApp" -eq 1 ]; then
  echo "== App: Abhaengigkeiten, Oberflaeche, Tauri-Huelle"
  (cd app && npm ci && npm run build)
  # Debug build without bundling: shows that the shell compiles and links against WebKitGTK.
  (cd app && npx tauri build --debug --no-bundle -- --locked)
  echo "== Sandbox-Selbsttest (Release-Gate)"
  # Same verdict as ci.yml: known findings (scripts/sandbox-bekannt.json) only warn, anything else stops.
  ziel=${CARGO_TARGET_DIR:-app/src-tauri/target}
  nachweis="$(mktemp -d)/sandbox-nachweis.json"
  bash scripts/sandbox-selbsttest.sh "$ziel/debug/lern-app" "$nachweis" || true
  code=0
  node scripts/sandbox-bekannt.mjs "$nachweis" linux || code=$?
  [ "$code" -eq 0 ] || [ "$code" -eq 10 ] || { echo "Sandbox-Selbsttest nicht bestanden." >&2; exit 1; }
fi

if ! command -v claude >/dev/null 2>&1; then
  echo "Hinweis: Claude Code fehlt noch:  curl -fsSL https://claude.ai/install.sh | bash"
fi
echo "Fertig."
