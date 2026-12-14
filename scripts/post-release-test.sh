#!/usr/bin/env bash
# Post-release verification of a real Linux .AppImage on an isolated throwaway test vault.
#
#   scripts/post-release-test.sh <version> <appimage-pfad> [--aus <ordner>]
#   scripts/post-release-test.sh --selbsttest
#
# Checks:
#   1. GitHub release tag v<version> in Oisela/lernplattform-releases (fallback: Oisela/brainfog)
#   2. --appimage-extract: lern-mcp present, wortliste/ present, 0 Dev/Yellow markers
#   3. Live launch under xvfb-run on a fresh isolated test vault (8 s alive, no panic/crash)
#   4. Optional screenshots (Ctrl+1..Ctrl+5) if xdotool and (import or scrot) are installed
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/bau/schonen.sh"

NULL_GELB_REGEX='DevLeiste|DevPfade|DEMO ·|sf-dev-demo|data-kachel-grenze'

# Guard: never allow a non-empty vault without "test": true in vault.json.
nur_testvault() {
  [ -z "$(ls -A "$1" 2>/dev/null)" ] || grep -qE '"test"[[:space:]]*:[[:space:]]*true' "$1/vault.json" 2>/dev/null \
    || { echo "$1 ist kein Test-Vault, Abbruch." >&2; return 2; }
}

# Checks extracted directory (text assets and binaries) for forbidden Dev/Yellow markers.
pruefe_null_gelb() {
  local dir="$1"
  local funde
  funde=$(grep -rnI -E "$NULL_GELB_REGEX" "$dir" 2>/dev/null || true)
  if [ -n "$funde" ]; then
    echo "Null-Gelb fehlgeschlagen (Textdateien):" >&2
    echo "$funde" | head -n 20 >&2
    return 1
  fi
  # Also inspect embedded frontend bytes in ELF binaries if `strings` is present.
  if command -v strings >/dev/null 2>&1; then
    local bin
    while IFS= read -r bin; do
      if strings "$bin" | grep -qE "$NULL_GELB_REGEX"; then
        echo "Null-Gelb fehlgeschlagen (Binary $bin)" >&2
        return 1
      fi
    done < <(find "$dir" -type f -executable -name "lern-app*" 2>/dev/null)
  fi
  return 0
}

selbsttest() {
  local t
  t=$(mktemp -d)
  trap 'rm -rf "$t"' RETURN

  # 1. Vault guard: empty, spaced & compact test vaults pass; real vault rejected.
  nur_testvault "$t/leer" || { echo "Selbsttest: leerer Ordner abgelehnt" >&2; return 1; }
  mkdir -p "$t/testvault" "$t/testvault-kompakt" "$t/echtvault"
  echo '{"test": true}' >"$t/testvault/vault.json"
  nur_testvault "$t/testvault" || { echo "Selbsttest: Test-Vault abgelehnt" >&2; return 1; }
  printf '{"id":"post-release-test","name":"Post-Release-Test","test":true}\n' >"$t/testvault-kompakt/vault.json"
  nur_testvault "$t/testvault-kompakt" || { echo "Selbsttest: kompakter Test-Vault abgelehnt" >&2; return 1; }
  echo '{"id": "real"}' >"$t/echtvault/vault.json"
  ! nur_testvault "$t/echtvault" 2>/dev/null || { echo "Selbsttest: echter Vault angenommen" >&2; return 1; }

  # 2. Null-Gelb check: clean tree passes, leaked marker fails.
  mkdir -p "$t/sauber/assets" "$t/schmutzig/assets"
  echo "console.log('ok');" >"$t/sauber/assets/app.js"
  pruefe_null_gelb "$t/sauber" || { echo "Selbsttest: sauberer Ordner abgelehnt" >&2; return 1; }
  echo "const x = 'sf-dev-demo';" >"$t/schmutzig/assets/app.js"
  ! pruefe_null_gelb "$t/schmutzig" 2>/dev/null || { echo "Selbsttest: Dev-Marker nicht erkannt" >&2; return 1; }

  echo "Selbsttest post-release-test bestanden."
}

if [ "${1:-}" = "--selbsttest" ]; then
  selbsttest
  exit $?
fi

if [ $# -lt 2 ]; then
  echo "Aufruf: $0 <version> <appimage-pfad> [--aus <ordner>] | --selbsttest" >&2
  exit 2
fi

VERSION="${1#v}"
APPIMAGE=$(realpath "$2")
shift 2
AUS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --aus) AUS=$(realpath -m "$2"); shift 2 ;;
    *) echo "Unbekanntes Argument: $1" >&2; exit 2 ;;
  esac
done

[ -f "$APPIMAGE" ] || { echo "AppImage nicht gefunden: $APPIMAGE" >&2; exit 2; }
chmod +x "$APPIMAGE"

TMP=$(mktemp -d)
aufraeumen() {
  local rc=$?
  pkill -P $$ 2>/dev/null || true
  rm -rf "$TMP" 2>/dev/null || true
  exit "$rc"
}
trap aufraeumen EXIT INT TERM

[ -n "$AUS" ] || AUS="$TMP/bilder"
mkdir -p "$AUS"

FEHLER=0
melde_fehler() { echo "[FEHLER] $1" >&2; FEHLER=$((FEHLER + 1)); }
melde_ok() { echo "[OK] $1"; }

# 1. Check GitHub release tag v<version>
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.-]+)?$ ]] \
  || { echo "Ungültige Version: $VERSION" >&2; exit 2; }
TAG="v${VERSION}"
RELEASE_OK=0
for REPO_NAME in Oisela/lernplattform-releases Oisela/brainfog; do
  if curl -fsSL --max-time 15 "https://api.github.com/repos/${REPO_NAME}/releases/tags/${TAG}" >/dev/null 2>&1; then
    melde_ok "Release-Tag ${TAG} in ${REPO_NAME} gefunden"
    RELEASE_OK=1
    break
  fi
done
[ "$RELEASE_OK" -eq 1 ] || melde_fehler "Release-Tag ${TAG} weder in Oisela/lernplattform-releases noch in Oisela/brainfog gefunden"

# 2. Extract AppImage & check contents + Null-Gelb
mkdir -p "$TMP/entpackt"
if (cd "$TMP/entpackt" && "$APPIMAGE" --appimage-extract >/dev/null 2>&1); then
  melde_ok "AppImage erfolgreich entpackt"
  ROOT="$TMP/entpackt/squashfs-root"
  if find "$ROOT" -name "lern-mcp*" -type f | grep -q .; then
    melde_ok "lern-mcp im AppImage vorhanden"
  else
    melde_fehler "lern-mcp fehlt im AppImage"
  fi
  if find "$ROOT" -type d -name "wortliste" | grep -q .; then
    melde_ok "wortliste/ im AppImage vorhanden"
  else
    melde_fehler "wortliste/ fehlt im AppImage"
  fi
  if pruefe_null_gelb "$ROOT"; then
    melde_ok "Null-Gelb-Check im AppImage bestanden (0 Treffer)"
  else
    melde_fehler "Verbotene Dev-/Gelb-Marker im AppImage gefunden"
  fi
else
  melde_fehler "Konnte AppImage nicht entpacken (--appimage-extract)"
fi

# 3. Launch AppImage under xvfb-run on fresh isolated test vault (8 s alive, no crash/panic)
command -v xvfb-run >/dev/null || { echo "xvfb-run fehlt: sudo apt install xvfb" >&2; exit 2; }

mkdir -p "$TMP/vault" "$TMP/daten" "$TMP/xdg/data" "$TMP/xdg/config" "$TMP/xdg/cache" "$TMP/xdg/runtime"
chmod 700 "$TMP/xdg/runtime"
printf '{"id":"post-release-test","name":"Post-Release-Test","test": true}\n' >"$TMP/vault/vault.json"
nur_testvault "$TMP/vault"

LOG="$TMP/app-stderr.log"
env -u WAYLAND_DISPLAY \
  GDK_BACKEND=x11 \
  DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null/kein-bus \
  LERN_VAULT="$TMP/vault" \
  LERN_APP_DATEN="$TMP/daten" \
  XDG_DATA_HOME="$TMP/xdg/data" \
  XDG_CONFIG_HOME="$TMP/xdg/config" \
  XDG_CACHE_HOME="$TMP/xdg/cache" \
  XDG_RUNTIME_DIR="$TMP/xdg/runtime" \
  xvfb-run -a -s "-screen 0 1440x900x24" bash -c '
    "$1" >"$2.out" 2>"$2" &
    APP_PID=$!
    sleep 8
    if ! kill -0 "$APP_PID" 2>/dev/null; then
      echo "CRASH: Prozess vor Ablauf von 8 s beendet" >&2
      exit 1
    fi
    # Optional screenshots of main views (Ctrl+1..Ctrl+5) if xdotool + (import or scrot) exist.
    if command -v xdotool >/dev/null 2>&1 && (command -v import >/dev/null 2>&1 || command -v scrot >/dev/null 2>&1); then
      for i in 1 2 3 4 5; do
        xdotool key "ctrl+${i}" 2>/dev/null || true
        sleep 1
        if command -v import >/dev/null 2>&1; then
          import -window root "$3/ansicht-${i}.png" 2>/dev/null || true
        else
          scrot "$3/ansicht-${i}.png" 2>/dev/null || true
        fi
      done
    else
      echo "Hinweis: xdotool oder import/scrot fehlt – optionale Fenster-Screenshots übersprungen."
    fi
    kill "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
  ' _ "$APPIMAGE" "$LOG" "$AUS" \
  && melde_ok "AppImage lief 8 s stabil unter xvfb-run" \
  || melde_fehler "AppImage-Start fehlgeschlagen oder vorzeitig abgestürzt"

if [ -f "$LOG" ] && grep -qiE 'panicked at|SIGSEGV|Segmentation fault|fatal runtime error|core dumped' "$LOG"; then
  melde_fehler "Panic/Crash in stderr gefunden (siehe $LOG)"
  tail -n 20 "$LOG" >&2
else
  melde_ok "Keine Panics/Crashes in stderr"
fi

if [ "$FEHLER" -gt 0 ]; then
  echo "Post-Release-Test FEHLGESCHLAGEN ($FEHLER Fehler)." >&2
  exit 1
fi
echo "Post-Release-Test BESTANDEN (v${VERSION})."
