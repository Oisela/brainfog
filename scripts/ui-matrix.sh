#!/usr/bin/env bash
# Visual & DOM audit matrix of the real app (Linux, Karte 3242 / AT-05).
# Standard: 120 shots -> 30 2x2 contain contact sheets + 64-combo live DOM audit sweep.
# --voll:   288 shots -> 72 2x2 contain contact sheets + 64-combo live DOM audit sweep.
#
#   scripts/ui-matrix.sh --aus <ordner> [--app <lern-app>] [--baseline <ordner>]
#                        [--voll] [--nur-themen ...] [--nur-sprachen de,en]
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=$PWD

AUS="$REPO/ui-bilder/matrix-$(date +%F_%H%M%S)"
APP_FERTIG=""
PORT=${LERN_TREIBER_PORT:-4444}
EXTRA=()
while [ $# -gt 0 ]; do
  case "$1" in
    --aus) AUS=$(realpath -m "$2"); shift 2 ;;
    --app) APP_FERTIG=$(realpath "$2"); shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --baseline) EXTRA+=(--baseline "$(realpath "$2")"); shift 2 ;;
    --voll) EXTRA+=(--voll); shift ;;
    --nur-themen) EXTRA+=(--nur-themen "$2"); shift 2 ;;
    --nur-sprachen) EXTRA+=(--nur-sprachen "$2"); shift 2 ;;
    *) echo "Aufruf: $0 --aus <ordner> [--app <lern-app>] [--baseline <ordner>] [--voll] [--nur-themen ...] [--nur-sprachen de,en]" >&2; exit 2 ;;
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
trap 'rm -rf "$TMP" 2>/dev/null || true' EXIT
mkdir -p "$AUS"

if [ -n "$APP_FERTIG" ]; then
  BIN=$APP_FERTIG
else
  (cd app && npm run tauri -- build --debug --no-bundle)
  ZIEL=$(cargo metadata --format-version 1 --no-deps --manifest-path app/src-tauri/Cargo.toml \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).target_directory))')
  BIN="$ZIEL/debug/lern-app"
fi
[ -x "$BIN" ] || { echo "App nicht gefunden: $BIN" >&2; exit 2; }
cp "$BIN" "$TMP/lern-app"
chmod +x "$TMP/lern-app"
APP="$TMP/lern-app"

cp -r docs/beispiel/vault "$TMP/vault"
mkdir -p "$TMP/dateien/Mechanik/Übungen" "$TMP/dateien/00_Inbox"
cp crates/lern-core/src/testvault/blatt-optik.pdf "$TMP/dateien/Mechanik/Übungen/Blatt 1.pdf"
printf '# Drehimpuls\n\nFür eine Punktmasse gilt $\\vec L = \\vec r \\times \\vec p$, siehe [[Verweis]].\n' >"$TMP/dateien/Mechanik/Drehimpuls.md"
printf 'Fragen für die Übung\n' >"$TMP/dateien/00_Inbox/Fragen.md"
printf '# Verweis\n\nZurück zu [[Drehimpuls]].\n' >"$TMP/dateien/Mechanik/Verweis.md"
lern() { cargo run -q -p lern-cli --bin lern -- "$@"; }
lern geraet ui-matrix --vault "$TMP/vault"
DV=$(lern dateien --vault "$TMP/vault" einrichten "$TMP/dateien" | awk '{print $2}')
lern dateien --vault "$TMP/vault" einlesen "$DV" >/dev/null
lern dateien --vault "$TMP/vault" schalter "$DV" Mechanik cortex an >/dev/null
lern dateien --vault "$TMP/vault" drive-befehl --aus >/dev/null
mkdir -p "$TMP/daten" "$TMP/xdg/data" "$TMP/xdg/config" "$TMP/xdg/cache" "$TMP/xdg/runtime"
chmod 700 "$TMP/xdg/runtime"

env DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null/kein-bus LERN_APP_DATEN="$TMP/daten" XDG_DATA_HOME="$TMP/xdg/data" XDG_CONFIG_HOME="$TMP/xdg/config" \
  XDG_CACHE_HOME="$TMP/xdg/cache" XDG_RUNTIME_DIR="$TMP/xdg/runtime" \
  http_proxy="" https_proxy="" all_proxy="" HTTP_PROXY="" HTTPS_PROXY="" ALL_PROXY="" NO_PROXY="*" no_proxy="*" \
  xvfb-run -a -s "-screen 0 2000x1200x24" bash -c '
    frei() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
    eigen() { [ -n "$2" ] && ss -Hltnp "sport = :$1" | grep -q "pid=$2,"; }
    stopp() { [ -n "${TD:-}" ] || return 0; pkill -P "$TD" 2>/dev/null || true; kill "$TD" 2>/dev/null || true; }
    trap stopp EXIT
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
    eigen "$P" "$TD" || { echo "Kein freier Port für den Treiber." >&2; exit 2; }
    node "$4/scripts/ui-matrix.mjs" --app "$5" --vault "$3/vault" --aus "$6" --port "$P" "${@:7}"
  ' _ "$PORT" "$TREIBER" "$TMP" "$REPO" "$APP" "$AUS" "${EXTRA[@]}"

echo "Matrix: $AUS"
