#!/usr/bin/env bash
# scripts/mcp-buehne.sh
# Baut lern-mcp (release), kopiert ihn nach ~/.local/bin/lern-mcp,
# startet systemctl --user restart lern-mcp und prüft Dienst sowie Vault-Pfad.
# Aufruf:
#   scripts/mcp-buehne.sh          # Bauen, installieren, neustarten, prüfen
#   scripts/mcp-buehne.sh --pruefe # Nur prüfen (ohne Bauen/Neustart)
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
BIN_ZIEL="$HOME/.local/bin/lern-mcp"
SERVICE_NAME="lern-mcp"
SERVICE_FILE="$HOME/.config/systemd/user/${SERVICE_NAME}.service"
APP_STAND="${LERN_APP_DATEN:-$HOME/.local/share/at.oisela.lernplattform}/update-stand.json"

PRUEFE_NUR=false
if [ "${1:-}" = "--pruefe" ]; then
  PRUEFE_NUR=true
elif [ -n "${1:-}" ]; then
  echo "Verwendung: $0 [--pruefe]" >&2
  exit 1
fi

if [ "$PRUEFE_NUR" = false ]; then
  echo "== Baue lern-mcp (release)"
  cargo build --release --manifest-path "$REPO/Cargo.toml" -p lern-mcp

  TARGET_DIR="$(cargo metadata --format-version 1 --no-deps --manifest-path "$REPO/Cargo.toml" | jq -r .target_directory)"

  echo "== Sichere bestehende Binärdatei"
  if [ -f "$BIN_ZIEL" ]; then
    cp -p "$BIN_ZIEL" "$BIN_ZIEL.bak"
  fi

  echo "== Kopiere nach $BIN_ZIEL"
  mkdir -p "$HOME/.local/bin"
  install -m 755 "$TARGET_DIR/release/lern-mcp" "$BIN_ZIEL"

  echo "== Starte systemd-Dienst $SERVICE_NAME neu"
  systemctl --user restart "$SERVICE_NAME"
  sleep 2

  if ! systemctl --user is-active --quiet "$SERVICE_NAME"; then
    echo "Fehler: systemd-Dienst '$SERVICE_NAME' läuft nach Neustart nicht!" >&2
    if [ -f "$BIN_ZIEL.bak" ]; then
      echo "Stelle Backup wieder her: $BIN_ZIEL.bak -> $BIN_ZIEL" >&2
      mv -f "$BIN_ZIEL.bak" "$BIN_ZIEL"
      systemctl --user restart "$SERVICE_NAME" || true
      sleep 2
      if systemctl --user is-active --quiet "$SERVICE_NAME"; then
        echo "Hinweis: Dienst '$SERVICE_NAME' nach Rollback wieder aktiv." >&2
      else
        echo "Fehler: Dienst '$SERVICE_NAME' ist auch nach Rollback nicht aktiv!" >&2
      fi
    fi
    exit 1
  fi
fi

echo "== Prüfe lern-mcp Dienst"
if ! systemctl --user is-active --quiet "$SERVICE_NAME"; then
  echo "Fehler: systemd-Dienst '$SERVICE_NAME' läuft nicht (nicht active)!" >&2
  exit 1
fi
echo "OK: Dienst '$SERVICE_NAME' läuft."

echo "== Prüfe Vault-Pfade (Dienst vs. App)"

# 1. Vault-Pfad aus dem systemd-Dienst ermitteln
MCP_VAULT=""
if [ -f "$SERVICE_FILE" ]; then
  MCP_VAULT="$(grep -o -E -- '--vault[[:space:]]+("[^"]+"|[[:graph:]]+)' "$SERVICE_FILE" 2>/dev/null | head -n1 | sed -E 's/^--vault[[:space:]]+//; s/^"//; s/"$//' || true)"
fi
if [ -z "$MCP_VAULT" ]; then
  MCP_VAULT="$(systemctl --user cat "$SERVICE_NAME" 2>/dev/null | grep -o -E -- '--vault[[:space:]]+("[^"]+"|[[:graph:]]+)' | head -n1 | sed -E 's/^--vault[[:space:]]+//; s/^"//; s/"$//' || true)"
fi

if [ -z "$MCP_VAULT" ]; then
  echo "Fehler: Konnte --vault Argument aus dem Dienst '$SERVICE_NAME' nicht ermitteln." >&2
  exit 1
fi

# 2. Vault-Pfad aus der App ermitteln
if [ ! -f "$APP_STAND" ]; then
  echo "Fehler: App-Stand-Datei nicht gefunden: $APP_STAND" >&2
  exit 1
fi

if ! command -v jq >/dev/null 2>&1; then
  echo "Fehler: 'jq' wird zur Auswertung von $APP_STAND benötigt." >&2
  exit 1
fi

APP_VAULT="$(jq -r '.vault.pfad // empty' "$APP_STAND" 2>/dev/null || true)"

if [ -z "$APP_VAULT" ]; then
  echo "Fehler: Konnte vault.pfad aus $APP_STAND nicht ermitteln." >&2
  exit 1
fi

# 3. Beide Pfade auflösen und abgleichen
MCP_CANON="$(realpath "$MCP_VAULT" 2>/dev/null || echo "$MCP_VAULT")"
APP_CANON="$(realpath "$APP_VAULT" 2>/dev/null || echo "$APP_VAULT")"

if [ "$MCP_CANON" != "$APP_CANON" ]; then
  echo "Fehler: Vault-Pfad des MCP-Dienstes stimmt nicht mit dem der App überein!" >&2
  echo "  Dienst: $MCP_VAULT ($MCP_CANON)" >&2
  echo "  App:    $APP_VAULT ($APP_CANON)" >&2
  exit 1
fi

if [ ! -d "$MCP_CANON" ]; then
  echo "Fehler: Vault-Verzeichnis existiert nicht: $MCP_CANON" >&2
  exit 1
fi

echo "OK: MCP-Dienst und App nutzen denselben Vault: $MCP_CANON"
