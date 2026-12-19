#!/usr/bin/env bash
# Automated full test of the real app (v0.8.33, sequences A–F) on an isolated throwaway test vault.
# Runs under nice 19 / ionice idle (scripts/bau/schonen.sh), builds debug binary with --features abo-motor
# and lern-mcp (or reuses --app), launches tauri-driver under Xvfb and executes scripts/app-volltest.mjs.
#
#   scripts/app-volltest.sh [--aus <ordner>] [--app <lern-app>] [--port 4444] [--nur A,B,...]
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/bau/schonen.sh"
cd "$(dirname "$0")/.."
REPO=$PWD

AUS="$REPO/ui-bilder/volltest-$(date +%F_%H%M%S)"
APP_FERTIG=""
PORT=${LERN_TREIBER_PORT:-4444}
NUR=""
while [ $# -gt 0 ]; do
  case "$1" in
    --aus) AUS=$(realpath -m "$2"); shift 2 ;;
    --app) APP_FERTIG=$(realpath "$2"); shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --nur) NUR="$2"; shift 2 ;;
    *) echo "Aufruf: $0 [--aus <ordner>] [--app <lern-app>] [--port 4444] [--nur A,B,...]" >&2; exit 2 ;;
  esac
done

command -v tauri-driver >/dev/null || { echo "tauri-driver fehlt: cargo install tauri-driver --locked" >&2; exit 2; }
command -v xvfb-run >/dev/null || { echo "xvfb-run fehlt: sudo apt install xvfb" >&2; exit 2; }
command -v node >/dev/null || { echo "node fehlt" >&2; exit 2; }

TREIBER=$(command -v WebKitWebDriver || true)
if [ -z "$TREIBER" ]; then
  WK_VER=$(dpkg-query -W -f='${Version}' libwebkit2gtk-4.1-0 2>/dev/null || true)
  CACHE_DIR="$HOME/.cache/lern-ui-bilder/${WK_VER:-unbekannt}"
  TREIBER="$CACHE_DIR/WebKitWebDriver"
  if [ ! -x "$TREIBER" ]; then
    echo "WebKitWebDriver fehlt, hole webkitgtk-webdriver nach $CACHE_DIR (ohne sudo) …"
    mkdir -p "$CACHE_DIR"
    (cd "$CACHE_DIR" && rm -f ./*.deb && apt-get download -q webkitgtk-webdriver${WK_VER:+=$WK_VER} \
      && dpkg-deb --fsys-tarfile webkitgtk-webdriver_*.deb | tar -xO ./usr/bin/WebKitWebDriver >WebKitWebDriver \
      && chmod +x WebKitWebDriver && rm -f ./*.deb) \
      || { echo "Konnte WebKitWebDriver nicht holen. Bitte: sudo apt install webkitgtk-webdriver" >&2; exit 2; }
  fi
fi

TMP=$(mktemp -d)
aufraeumen() {
  local rc=$?
  # Kill any leftover child processes started in this shell cleanly.
  pkill -P $$ 2>/dev/null || true
  rm -rf "$TMP" 2>/dev/null || true
  exit "$rc"
}
trap aufraeumen EXIT INT TERM
mkdir -p "$AUS"

ZIEL=$(cargo metadata --format-version 1 --no-deps --manifest-path app/src-tauri/Cargo.toml \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).target_directory))')

if [ -n "$APP_FERTIG" ]; then
  BIN=$APP_FERTIG
else
  echo "Baue Debug-Build (--features abo-motor, eingebaute app/dist) …"
  (cd app && npm run tauri -- build --debug --no-bundle --features abo-motor)
  BIN="$ZIEL/debug/lern-app"
fi
[ -x "$BIN" ] || { echo "App nicht gefunden: $BIN" >&2; exit 2; }

echo "Baue lern-mcp neben die App …"
cargo build -q -p lern-mcp --target-dir "$ZIEL"
cp "$BIN" "$TMP/lern-app"
cp "$ZIEL/debug/lern-mcp" "$TMP/lern-mcp"
chmod +x "$TMP/lern-app" "$TMP/lern-mcp"
APP="$TMP/lern-app"

# Isolated test vault + Datei-Vaults + sync test scripts (never touches any real vault).
lern() { cargo run -q -p lern-cli --bin lern -- "$@"; }
lern testvault "$TMP/vault" --vorlage docs/beispiel/vault >/dev/null
lern testvault-dateien "$TMP" --vault "$TMP/vault" >/dev/null
BLATT_DATEI_ID=""
for VID in $(lern dateien --vault "$TMP/vault" liste | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s||"[]").map(v=>v.id).join(" ")))'); do
  BLATT_DATEI_ID=$(lern dateien --vault "$TMP/vault" zeige "$VID" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const f=JSON.parse(s||"[]").find(d=>String(d.pfad||"").endsWith("Übungsblatt 5.pdf"));if(f?.kennung)console.log(f.kennung)})')
  [ -z "$BLATT_DATEI_ID" ] || break
done
node "$REPO/scripts/app-volltest.mjs" --seed "$TMP/vault" ${BLATT_DATEI_ID:+--datei-id "$BLATT_DATEI_ID"}
cat <<'EOF' >"$TMP/abgleich-ok.sh"
#!/bin/sh
DIR="$(dirname "$0")"
[ -e "$DIR/vault-a/00_Inbox/Blatt 5.pdf" ] || cp "$DIR/neu/Blatt 5.pdf" "$DIR/vault-a/00_Inbox/"
EOF
printf '#!/bin/sh\necho "Google Drive nicht erreichbar (Test)" >&2\nexit 1\n' >"$TMP/abgleich-fehler.sh"
chmod +x "$TMP/abgleich-ok.sh" "$TMP/abgleich-fehler.sh"
lern dateien --vault "$TMP/vault" drive-befehl "$TMP/abgleich-ok.sh" >/dev/null

mkdir -p "$TMP/daten" "$TMP/xdg/data" "$TMP/xdg/config" "$TMP/xdg/cache" "$TMP/xdg/runtime"
chmod 700 "$TMP/xdg/runtime"

EXTRA=()
[ -z "$NUR" ] || EXTRA=(--nur "$NUR")

env -u WAYLAND_DISPLAY \
  GDK_BACKEND=x11 \
  DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null/kein-bus \
  LERN_VAULT="$TMP/vault" \
  LERN_APP_DATEN="$TMP/daten" \
  XDG_DATA_HOME="$TMP/xdg/data" \
  XDG_CONFIG_HOME="$TMP/xdg/config" \
  XDG_CACHE_HOME="$TMP/xdg/cache" \
  XDG_RUNTIME_DIR="$TMP/xdg/runtime" \
  http_proxy="" https_proxy="" all_proxy="" HTTP_PROXY="" HTTPS_PROXY="" ALL_PROXY="" \
  NO_PROXY="127.0.0.1,localhost" no_proxy="127.0.0.1,localhost" \
  xvfb-run -a -s "-screen 0 2000x1100x24" bash -c '
    frei() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
    eigen() { [ -n "$2" ] && ss -Hltnp "sport = :$1" | grep -q "pid=$2,"; }
    stopp() { [ -n "${TD:-}" ] || return 0; pkill -P "$TD" 2>/dev/null || true; kill "$TD" 2>/dev/null || true; }
    trap stopp EXIT INT TERM
    P=$1
    for VERSUCH in 1 2 3 4 5; do
      until frei "$P" && frei $((P + 1)); do P=$((P + 2)); done
      tauri-driver --port "$P" --native-port $((P + 1)) --native-driver "$2" >"$6/tauri-driver.log" 2>&1 &
      TD=$!
      for _ in $(seq 100); do
        eigen "$P" "$TD" && eigen $((P + 1)) "$(pgrep -P "$TD")" && break 2
        kill -0 "$TD" 2>/dev/null || break
        sleep 0.2
      done
      stopp
      P=$((P + 2))
    done
    eigen "$P" "$TD" || { echo "Kein freier Port für tauri-driver." >&2; exit 2; }
    node "$4/scripts/app-volltest.mjs" --app "$5" --vault "$3/vault" --ort "$3" --aus "$6" --dist "$4/app/dist" --port "$P" "${@:7}"
  ' _ "$PORT" "$TREIBER" "$TMP" "$REPO" "$APP" "$AUS" "${EXTRA[@]}"

echo "Volltest-Ergebnisse: $AUS"
