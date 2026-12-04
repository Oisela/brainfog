#!/usr/bin/env bash
# Leert die `incremental/`-Ordner im Cargo-Build-Cache, die über viele Branches hinweg ohne Grenze
# wachsen. `deps/` bleibt erhalten, damit Abhängigkeiten nicht neu übersetzt werden müssen.
#   bash scripts/cache-aufraeumen.sh           # einmal sofort aufräumen
#   bash scripts/cache-aufraeumen.sh --timer   # wöchentlichen systemd-Benutzer-Timer einrichten
#   bash scripts/cache-aufraeumen.sh --test    # Selbsttest in einem temporären Ordner
set -euo pipefail

SKRIPT="$(realpath "$0")"
REPO="$(cd "$(dirname "$SKRIPT")/.." && pwd)"

aufraeumen_ziel() {
  local ziel="$1"
  [ -d "$ziel" ] || return 0
  local p
  for p in "$ziel/debug/incremental" "$ziel/release/incremental"; do
    if [ -d "$p" ]; then
      rm -rf "$p"
      echo "Gelöscht: $p"
    fi
  done
}

selbsttest() {
  local tmp
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN
  mkdir -p "$tmp/debug/incremental/crate-a" "$tmp/release/incremental/crate-b" "$tmp/debug/deps"
  touch "$tmp/debug/incremental/crate-a/dep.bin" "$tmp/debug/deps/libfoo.rlib"
  CARGO_TARGET_DIR="$tmp" aufraeumen_alle "$tmp"
  [ ! -d "$tmp/debug/incremental" ] || { echo "FEHLER: debug/incremental noch da" >&2; return 1; }
  [ ! -d "$tmp/release/incremental" ] || { echo "FEHLER: release/incremental noch da" >&2; return 1; }
  [ -f "$tmp/debug/deps/libfoo.rlib" ] || { echo "FEHLER: debug/deps wurde angetastet" >&2; return 1; }
  echo "Selbsttest erfolgreich."
}

timer_einrichten() {
  local units="$HOME/.config/systemd/user"
  mkdir -p "$units"
  cat > "$units/lern-cache-aufraeumen.service" <<EOF
[Unit]
Description=Cargo-Incremental-Cache der Lernplattform aufräumen

[Service]
Type=oneshot
ExecStart="/usr/bin/env" "bash" "$SKRIPT"
EOF
  cat > "$units/lern-cache-aufraeumen.timer" <<EOF
[Unit]
Description=Wöchentlich incremental/ im Cargo-Cache löschen

[Timer]
OnCalendar=weekly
Persistent=true

[Install]
WantedBy=timers.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now lern-cache-aufraeumen.timer
  echo "Wöchentlicher Timer aktiviert: lern-cache-aufraeumen.timer"
}

aufraeumen_alle() {
  if [ "$#" -gt 0 ]; then
    local z
    for z in "$@"; do aufraeumen_ziel "$z"; done
    return 0
  fi
  local -a ziele=(
    "${CARGO_TARGET_DIR:-}"
    "/mnt/daten/bau/cargo-target"
    "$HOME/.cache/cargo-target"
    "$(dirname "$REPO")/.cargo-target"
    "$REPO/target"
    "$REPO/app/src-tauri/target"
  )
  local gesehen=":"
  local z pfad
  for z in "${ziele[@]}"; do
    [ -n "$z" ] || continue
    [ -d "$z" ] || continue
    pfad="$(realpath "$z")"
    case "$gesehen" in
      *":$pfad:"*) continue ;;
    esac
    gesehen="${gesehen}${pfad}:"
    aufraeumen_ziel "$pfad"
  done
}

case "${1:-}" in
  --test) selbsttest ;;
  --timer) timer_einrichten ;;
  *) aufraeumen_alle "$@" ;;
esac
