#!/usr/bin/env bash
# Standalone Linux audio loopback test (v0.8.33, CW-T2): creates isolated virtual PulseAudio/PipeWire
# devices (brainfog_test_mikro + brainfog_test_kopfhoerer) without sudo and without touching real
# system default audio devices or any real vault.
#
#   scripts/audio-volltest.sh [--aus <ordner>] [--app <lern-app>] [--port 4444]
#   scripts/audio-volltest.sh --selbsttest
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/bau/schonen.sh"
cd "$(dirname "$0")/.."
REPO=$PWD

# Guard: never allow a non-empty vault without "test": true in vault.json (whitespace-tolerant).
nur_testvault() {
  [ -z "$(ls -A "$1" 2>/dev/null)" ] || grep -qE '"test"[[:space:]]*:[[:space:]]*true' "$1/vault.json" 2>/dev/null \
    || { echo "$1 ist kein Test-Vault, Abbruch." >&2; return 2; }
}

# Preserve PipeWire runtime dir when isolating XDG_RUNTIME_DIR so CPAL/ALSA reaches pipewire-0.
pipewire_runtime_dir() {
  if [ -n "${PIPEWIRE_RUNTIME_DIR:-}" ]; then
    printf '%s\n' "$PIPEWIRE_RUNTIME_DIR"
  elif [ -n "${XDG_RUNTIME_DIR:-}" ]; then
    printf '%s\n' "$XDG_RUNTIME_DIR"
  elif [ -S "/run/user/$(id -u)/pipewire-0" ]; then
    printf '/run/user/%s\n' "$(id -u)"
  fi
}

# Write a temporary ALSA config inside $1 (removed with $TMP on EXIT) routing CPAL's ALSA
# default PCM through PipeWire directly to the virtual microphone and headphones.
schreibe_alsa_konfig() {
  local dir=$1 capture=$2 playback=$3
  local override="$dir/alsa-pipewire-test.conf"
  local cfg="$dir/alsa.conf"
  cat >"$override" <<EOF
pcm.!default {
    type pipewire
    capture_node "$capture"
    playback_node "$playback"
    hint {
        show on
        description "Brainfog Test Audio (PipeWire)"
    }
}

ctl.!default {
    type pipewire
}
EOF
  if [ -r /usr/share/alsa/alsa.conf ]; then
    cat >"$cfg" <<EOF
</usr/share/alsa/alsa.conf>
@hooks [
    {
        func load
        files [
            "$override"
        ]
        errors false
    }
]
EOF
  else
    cp "$override" "$cfg"
  fi
  printf '%s\n' "$cfg"
}

selbsttest() {
  local t
  t=$(mktemp -d)
  trap 'rm -rf "$t"' RETURN

  # 1. Test-Vault guard: empty, spaced, compact pass; real vault rejected.
  nur_testvault "$t/leer" || { echo "Selbsttest: leerer Ordner abgelehnt" >&2; return 1; }
  mkdir -p "$t/spaced" "$t/kompakt" "$t/echt"
  echo '{"test": true}' >"$t/spaced/vault.json"
  nur_testvault "$t/spaced" || { echo "Selbsttest: Test-Vault abgelehnt" >&2; return 1; }
  printf '{"id":"audio-test","test":true}\n' >"$t/kompakt/vault.json"
  nur_testvault "$t/kompakt" || { echo "Selbsttest: kompakter Test-Vault abgelehnt" >&2; return 1; }
  echo '{"id": "echt"}' >"$t/echt/vault.json"
  ! nur_testvault "$t/echt" 2>/dev/null || { echo "Selbsttest: echter Vault angenommen" >&2; return 1; }

  # 2. Node unit tests for PCM/RMS, WAV generation, barge-in and live-latenz.jsonl.
  node --test "$REPO/scripts/audio-auswerten.test.mjs"

  # 3. CLI smoke test (WAV -> PCM -> Latenz -> Bericht).
  node "$REPO/scripts/audio-auswerten.mjs" wav "$t/probe.wav" --dauer 0.6 >/dev/null
  node "$REPO/scripts/audio-auswerten.mjs" pcm "$t/probe.wav" | grep -q '"ersterTonMs":0' \
    || { echo "Selbsttest: PCM-CLI fehlgeschlagen" >&2; return 1; }
  printf '{"zeit":"2026-12-10T22:00:00+01:00","erkennung_fertig_ms":180,"erstes_token_ms":540,"ton_hoerbar_ms":1200,"unterlaeufe":0,"unterlauf_ms":0}\n' >"$t/live-latenz.jsonl"
  node "$REPO/scripts/audio-auswerten.mjs" latenz "$t/live-latenz.jsonl" | grep -q '"runden":1' \
    || { echo "Selbsttest: Latenz-CLI fehlgeschlagen" >&2; return 1; }
  printf '{"espeakVerfuegbar":false,"schritte":[{"name":"Probe","status":"ok","dauerMs":42,"detail":"ok"}]}\n' >"$t/daten.json"
  node "$REPO/scripts/audio-auswerten.mjs" bericht --aus "$t/aus" --daten "$t/daten.json" >/dev/null
  [ -s "$t/aus/audio-bericht.json" ] && [ -s "$t/aus/audio-bericht.md" ] \
    || { echo "Selbsttest: Bericht-Dateien fehlen" >&2; return 1; }

  # 4. PipeWire runtime dir preservation & temporary ALSA_CONFIG_PATH routing.
  local pw_dir alsa_cfg
  pw_dir=$(PIPEWIRE_RUNTIME_DIR="/run/user/9999" XDG_RUNTIME_DIR="/tmp/leer" pipewire_runtime_dir)
  [ "$pw_dir" = "/run/user/9999" ] || { echo "Selbsttest: PIPEWIRE_RUNTIME_DIR nicht erhalten ($pw_dir)" >&2; return 1; }
  pw_dir=$(PIPEWIRE_RUNTIME_DIR="" XDG_RUNTIME_DIR="/run/user/1234" pipewire_runtime_dir)
  [ "$pw_dir" = "/run/user/1234" ] || { echo "Selbsttest: XDG_RUNTIME_DIR-Fallback für PipeWire fehlgeschlagen ($pw_dir)" >&2; return 1; }

  alsa_cfg=$(schreibe_alsa_konfig "$t" brainfog_test_mikro brainfog_test_kopfhoerer)
  [ -s "$alsa_cfg" ] || { echo "Selbsttest: ALSA-Konfig fehlt ($alsa_cfg)" >&2; return 1; }
  grep -q 'type pipewire' "$t/alsa-pipewire-test.conf" \
    && grep -q 'capture_node "brainfog_test_mikro"' "$t/alsa-pipewire-test.conf" \
    && grep -q 'playback_node "brainfog_test_kopfhoerer"' "$t/alsa-pipewire-test.conf" \
    || { echo "Selbsttest: ALSA-PipeWire-Routing unvollständig" >&2; return 1; }
  if command -v aplay >/dev/null 2>&1 && [ -r /usr/share/alsa/alsa.conf ]; then
    ALSA_CONFIG_PATH="$alsa_cfg" aplay -L 2>/dev/null | grep -q 'Brainfog Test Audio (PipeWire)' \
      || { echo "Selbsttest: aplay -L löst ALSA_CONFIG_PATH default nicht auf Brainfog Test Audio auf" >&2; return 1; }
  fi

  echo "Audio-Volltest Selbsttest bestanden."
}

AUS="$REPO/ui-bilder/audio-$(date +%F_%H%M%S)"
APP_FERTIG=""
PORT=${LERN_TREIBER_PORT:-4444}
while [ $# -gt 0 ]; do
  case "$1" in
    --selbsttest) selbsttest; exit 0 ;;
    --aus) AUS=$(realpath -m "$2"); shift 2 ;;
    --app) APP_FERTIG=$(realpath "$2"); shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    *) echo "Aufruf: $0 [--aus <ordner>] [--app <lern-app>] [--port 4444] | --selbsttest" >&2; exit 2 ;;
  esac
done

for cmd in pactl paplay parec node xvfb-run tauri-driver; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "$cmd fehlt." >&2; exit 2; }
done
pactl info >/dev/null 2>&1 || { echo "Kein laufender PipeWire-/PulseAudio-Daemon erreichbar (pactl info fehlgeschlagen)." >&2; exit 2; }

TREIBER=$(command -v WebKitWebDriver || true)
if [ -z "$TREIBER" ]; then
  WK_VER=$(dpkg-query -W -f='${Version}' libwebkit2gtk-4.1-0 2>/dev/null || true)
  CACHE_DIR="$HOME/.cache/lern-ui-bilder/${WK_VER:-unbekannt}"
  TREIBER="$CACHE_DIR/WebKitWebDriver"
  [ -x "$TREIBER" ] || { echo "WebKitWebDriver fehlt (z. B. via scripts/app-volltest.sh oder apt install webkitgtk-webdriver)." >&2; exit 2; }
fi

TMP=$(mktemp -d)
MOD_KOPF=""
MOD_MIKRO_BUS=""
MOD_MIKRO=""

aufraeumen() {
  local rc=$?
  pkill -P $$ 2>/dev/null || true
  # Always unload virtual audio modules in reverse order; never touch real default devices.
  [ -n "$MOD_MIKRO" ] && pactl unload-module "$MOD_MIKRO" >/dev/null 2>&1 || true
  [ -n "$MOD_MIKRO_BUS" ] && pactl unload-module "$MOD_MIKRO_BUS" >/dev/null 2>&1 || true
  [ -n "$MOD_KOPF" ] && pactl unload-module "$MOD_KOPF" >/dev/null 2>&1 || true
  rm -rf "$TMP" 2>/dev/null || true
  exit "$rc"
}
trap aufraeumen EXIT INT TERM
mkdir -p "$AUS"

# Create isolated virtual headphones + fake microphone without changing system defaults.
MOD_KOPF=$(pactl load-module module-null-sink \
  sink_name=brainfog_test_kopfhoerer \
  sink_properties=device.description=Brainfog-Test-Kopfhoerer)
MOD_MIKRO_BUS=$(pactl load-module module-null-sink \
  sink_name=brainfog_test_mikro_bus \
  sink_properties=device.description=Brainfog-Test-Mikro-Bus)
MOD_MIKRO=$(pactl load-module module-remap-source \
  master=brainfog_test_mikro_bus.monitor \
  source_name=brainfog_test_mikro \
  source_properties=device.description=Brainfog-Test-Mikro)

# Generate German test speech WAVs (espeak-ng -v de, or synthetic PCM-WAV fallback).
ESPEAK=0
if command -v espeak-ng >/dev/null 2>&1; then
  ESPEAK=1
  espeak-ng -v de -w "$TMP/diktat.wav" "Hallo Brainfog, dies ist ein deutscher Sprachtest."
  espeak-ng -v de -w "$TMP/bargein.wav" "Stopp, warte kurz."
else
  echo "Hinweis: espeak-ng fehlt – nutze synthetische PCM-WAV als Fallback." >&2
  node "$REPO/scripts/audio-auswerten.mjs" wav "$TMP/diktat.wav" --dauer 1.5 --freq 220 >/dev/null
  node "$REPO/scripts/audio-auswerten.mjs" wav "$TMP/bargein.wav" --dauer 1.0 --freq 330 >/dev/null
fi

# Build or reuse --treiber debug binary (with --features abo-motor).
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

cp "$BIN" "$TMP/lern-app"
chmod +x "$TMP/lern-app"
APP="$TMP/lern-app"

# Create isolated throwaway test vault and verify guard before launching.
lern() { cargo run -q -p lern-cli --bin lern -- "$@"; }
lern testvault "$TMP/vault" --vorlage docs/beispiel/vault >/dev/null
nur_testvault "$TMP/vault"
lern testvault-dateien "$TMP" --vault "$TMP/vault" >/dev/null
lern dateien --vault "$TMP/vault" drive-befehl --aus >/dev/null

mkdir -p "$TMP/daten" "$TMP/xdg/data" "$TMP/xdg/config" "$TMP/xdg/cache" "$TMP/xdg/runtime"
chmod 700 "$TMP/xdg/runtime"

# Preserve PulseAudio & PipeWire runtime paths when isolating XDG_RUNTIME_DIR, and route
# CPAL's ALSA default device through PipeWire to the virtual test nodes (cleaned up with $TMP).
ORIG_PULSE_SERVER="${PULSE_SERVER:-}"
if [ -z "$ORIG_PULSE_SERVER" ] && [ -n "${XDG_RUNTIME_DIR:-}" ] && [ -S "$XDG_RUNTIME_DIR/pulse/native" ]; then
  ORIG_PULSE_SERVER="unix:$XDG_RUNTIME_DIR/pulse/native"
fi
ORIG_PIPEWIRE_RUNTIME_DIR=$(pipewire_runtime_dir)
ALSA_KONFIG=$(schreibe_alsa_konfig "$TMP" brainfog_test_mikro brainfog_test_kopfhoerer)

env -u WAYLAND_DISPLAY \
  GDK_BACKEND=x11 \
  DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null/kein-bus \
  PULSE_SERVER="$ORIG_PULSE_SERVER" \
  PULSE_SOURCE=brainfog_test_mikro \
  PULSE_SINK=brainfog_test_kopfhoerer \
  PIPEWIRE_RUNTIME_DIR="$ORIG_PIPEWIRE_RUNTIME_DIR" \
  ALSA_CONFIG_PATH="$ALSA_KONFIG" \
  LERN_VAULT="$TMP/vault" \
  LERN_APP_DATEN="$TMP/daten" \
  XDG_DATA_HOME="$TMP/xdg/data" \
  XDG_CONFIG_HOME="$TMP/xdg/config" \
  XDG_CACHE_HOME="$TMP/xdg/cache" \
  XDG_RUNTIME_DIR="$TMP/xdg/runtime" \
  http_proxy="" https_proxy="" all_proxy="" HTTP_PROXY="" HTTPS_PROXY="" ALL_PROXY="" \
  NO_PROXY="127.0.0.1,localhost" no_proxy="127.0.0.1,localhost" \
  xvfb-run -a -s "-screen 0 1600x1000x24" bash -c '
    frei() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
    eigen() { [ -n "$2" ] && ss -Hltnp "sport = :$1" | grep -q "pid=$2,"; }
    stopp() { [ -n "${TD:-}" ] || return 0; pkill -P "$TD" 2>/dev/null || true; kill "$TD" 2>/dev/null || true; }
    trap stopp EXIT INT TERM
    P=$1
    for _ in 1 2 3 4 5; do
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
    node "$4/scripts/audio-auswerten.mjs" lauf \
      --port "$P" \
      --app "$5" \
      --vault "$3/vault" \
      --aus "$6" \
      --mikro-bus brainfog_test_mikro_bus \
      --kopfhoerer-mon brainfog_test_kopfhoerer.monitor \
      --daten-dir "$3/daten" \
      --wav-diktat "$3/diktat.wav" \
      --wav-bargein "$3/bargein.wav" \
      --espeak "$7"
  ' _ "$PORT" "$TREIBER" "$TMP" "$REPO" "$APP" "$AUS" "$ESPEAK"

echo "Audio-Volltest-Bericht: $AUS/audio-bericht.md"
