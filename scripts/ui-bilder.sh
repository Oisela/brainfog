#!/usr/bin/env bash
# Screenshots of the real app (Linux): Dateien (tree, a PDF, a Markdown file), Fächer, Bau, Hans' bar with its
# commands, Einstellungen, Tutor page; each at 800, 1280
# and 1920 px wide, light and dark, and next to each picture a JSON with measured layout faults
# (scripts/ui-geometrie.mjs).
# Runs on the example vault (docs/beispiel/vault) in a throwaway copy, under Xvfb, with its own
# XDG folders and app data, so the user's running app, its settings and his real vault stay untouched.
#
#   scripts/ui-bilder.sh               -> ui-bilder/<datum>/*.png + *.json (git-ignored)
#   scripts/ui-bilder.sh --geometrie   -> the geometry check at 1024/1280/1920 px; fails on faults
#                                         not in scripts/ui-geometrie.ausnahmen (UI-GEOMETRIE)
#   scripts/ui-bilder.sh --selbsttest  -> proves on a broken page that every reason of the check fires
#   ... --app <lern-app>               -> use this debug build instead of building one (CI)
#
# Needs: tauri-driver (cargo install tauri-driver --locked), WebKitWebDriver (package
# webkitgtk-webdriver; without it the script fetches that package into ~/.cache, no sudo),
# xvfb-run, node, and what `npm run tauri build` needs anyway.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=$PWD
AUS="$REPO/ui-bilder/$(date +%F_%H%M%S)"
# First port tried (UI_BILDER_PORT, the driver takes PORT+1); busy pairs are skipped, see below.
PORT=${UI_BILDER_PORT:-4444}
MODUS=()
APP_FERTIG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --geometrie) MODUS=(--geometrie "$REPO/scripts/ui-geometrie.ausnahmen"); shift ;;
    --selbsttest) MODUS=(--selbsttest); shift ;;
    --app) APP_FERTIG=$(realpath "$2"); shift 2 ;;
    *) echo "Unbekanntes Argument: $1" >&2; exit 2 ;;
  esac
done

command -v tauri-driver >/dev/null || { echo "tauri-driver fehlt: cargo install tauri-driver --locked" >&2; exit 2; }
command -v xvfb-run >/dev/null || { echo "xvfb-run fehlt: sudo apt install xvfb" >&2; exit 2; }

TREIBER=$(command -v WebKitWebDriver || true)
if [ -z "$TREIBER" ]; then
  # The driver must match the installed WebKitGTK exactly; apt-get download takes that version.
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
# The document portal may leave a mount under xdg/runtime that cannot be removed; it must not fail the run.
trap 'rm -rf "$TMP" 2>/dev/null || true' EXIT
mkdir -p "$AUS"

if [ -n "$APP_FERTIG" ]; then
  BIN=$APP_FERTIG
else
  # Debug build with the frontend embedded (a plain cargo build would load the dev server).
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
# Since 0.5 the app opens with the first start until a Datei-Vault is set up on this device.
# A few files for the Explorer (0.5, D5): a Cortex with a PDF and a plain Markdown file without a header.
mkdir -p "$TMP/dateien/Mechanik/Übungen" "$TMP/dateien/00_Inbox"
cp crates/lern-core/src/testvault/blatt-optik.pdf "$TMP/dateien/Mechanik/Übungen/Blatt 1.pdf"
printf '# Drehimpuls\n\nFür eine Punktmasse gilt $\\vec L = \\vec r \\times \\vec p$, siehe [[Verweis]].\n' >"$TMP/dateien/Mechanik/Drehimpuls.md"
printf 'Fragen für die Übung\n' >"$TMP/dateien/00_Inbox/Fragen.md"
# The link of Drehimpuls leads here, so the Markdown picture shows a link back (0.5, A1).
printf '# Verweis\n\nZurück zu [[Drehimpuls]].\n' >"$TMP/dateien/Mechanik/Verweis.md"
lern() { cargo run -q -p lern-cli --bin lern -- "$@"; }
lern geraet ui-bilder --vault "$TMP/vault"
# Prints "Datei-Vault <ID> neu eingerichtet."
DV=$(lern dateien --vault "$TMP/vault" einrichten "$TMP/dateien" | awk '{print $2}')
lern dateien --vault "$TMP/vault" einlesen "$DV" >/dev/null
lern dateien --vault "$TMP/vault" schalter "$DV" Mechanik cortex an >/dev/null
# The app syncs on start: no Drive step here, it would start the desktop's real Drive sync.
lern dateien --vault "$TMP/vault" drive-befehl --aus >/dev/null
mkdir -p "$TMP/daten" "$TMP/xdg/data" "$TMP/xdg/config" "$TMP/xdg/cache" "$TMP/xdg/runtime"
chmod 700 "$TMP/xdg/runtime"

# Own XDG folders: localStorage and app data of the test instance must not touch the real app's.
# The D-Bus address points nowhere: otherwise the app under Xvfb reaches the desktop's keychain
# (on 11. 11. 2026 a run replaced the real API key). xvfb-run -a picks a free display; the screen
# is larger than the largest window.
env DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null/kein-bus LERN_APP_DATEN="$TMP/daten" XDG_DATA_HOME="$TMP/xdg/data" XDG_CONFIG_HOME="$TMP/xdg/config" \
  XDG_CACHE_HOME="$TMP/xdg/cache" XDG_RUNTIME_DIR="$TMP/xdg/runtime" \
  http_proxy="" https_proxy="" all_proxy="" HTTP_PROXY="" HTTPS_PROXY="" ALL_PROXY="" NO_PROXY="*" no_proxy="*" \
  xvfb-run -a -s "-screen 0 2000x1100x24" bash -c '
    # Runs at the same time on one PC race for ports: a driver that lost its port either exits
    # (tauri-driver) or keeps going and forwards to the other run'"'"'s WebKitWebDriver ("Maximum number
    # of active sessions"). So a pair counts only once both listeners belong to this driver.
    frei() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
    eigen() { [ -n "$2" ] && ss -Hltnp "sport = :$1" | grep -q "pid=$2,"; }
    stopp() { [ -n "${TD:-}" ] || return 0; pkill -P "$TD" 2>/dev/null; kill "$TD" 2>/dev/null; }
    trap stopp EXIT
    P=$1
    for VERSUCH in 1 2 3 4 5; do
      until frei "$P" && frei $((P + 1)); do P=$((P + 2)); done
      tauri-driver --port "$P" --native-port $((P + 1)) --native-driver "$2" >"$6/tauri-driver.log" 2>&1 &
      TD=$!
      # 20 s: a loaded PC starts the driver slowly.
      for _ in $(seq 100); do
        eigen "$P" "$TD" && eigen $((P + 1)) "$(pgrep -P "$TD")" && break 2
        kill -0 "$TD" 2>/dev/null || break
        sleep 0.2
      done
      stopp
      echo "Treiber auf Port $P nicht bereit (Versuch $VERSUCH), nehme den nächsten." >&2
      P=$((P + 2))
    done
    eigen "$P" "$TD" || { echo "Kein freier Port für den Treiber." >&2; exit 2; }
    node "$4/scripts/ui-bilder.mjs" --app "$5" --vault "$3/vault" --aus "$6" --port "$P" "${@:7}"
  ' _ "$PORT" "$TREIBER" "$TMP" "$REPO" "$APP" "$AUS" "${MODUS[@]}"

echo "Bilder: $AUS"
