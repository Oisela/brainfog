#!/usr/bin/env bash
# Macht einen Linux-Rechner (z. B. den Kubuntu-Tower) zum Server für claude.ai:
#   - lern-mcp als systemd-Benutzerdienst, Streamable HTTP auf 127.0.0.1:8765, mit Token
#   - `lern sync` alle 5 Minuten, damit die anderen Geräte die Änderungen bekommen
#   - Tailscale Funnel: https://<rechner>.<tailnet>.ts.net/mcp aus dem Internet (Port 443;
#     auf 8443 kam am 3. 11. keine Anfrage von claude.ai an). Anderer Port: LERN_FUNNEL_PORT=8443
# Aufruf aus dem Repo:  scripts/server-linux.sh [vault]   (Standard: ~/vault)
# Zurücknehmen:  systemctl --user disable --now lern-mcp lern-sync.timer
#                sudo tailscale funnel --https=443 off
set -euo pipefail

VAULT="$(realpath "${1:-$HOME/vault}")"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
KONF="$HOME/.config/lern-mcp"
UNITS="$HOME/.config/systemd/user"
PORT=8765
FUNNEL="${LERN_FUNNEL_PORT:-443}"

[ -f "$VAULT/vault.json" ] || { echo "Kein Vault unter $VAULT (vault.json fehlt). Erst klonen: git clone <vault-repo> $VAULT"; exit 1; }
command -v tailscale >/dev/null || { echo "Tailscale fehlt: curl -fsSL https://tailscale.com/install.sh | sh"; exit 1; }

echo "== lern und lern-mcp bauen (nach ~/.local/bin)"
cargo install --locked --path "$REPO/crates/lern-cli" --root "$HOME/.local"
cargo install --locked --path "$REPO/crates/lern-mcp" --root "$HOME/.local"

NAME="$(tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')"

echo "== Token (bleibt in $KONF/token.env)"
mkdir -p "$KONF" "$UNITS"
chmod 700 "$KONF"
if [ ! -f "$KONF/token.env" ]; then
  (umask 077 && echo "LERN_MCP_TOKEN=$(head -c 32 /dev/urandom | base64 | tr -d '+/=')" > "$KONF/token.env")
fi
chmod 600 "$KONF/token.env"
# Own token of the upload page /handschrift: it lands in the Boox browser, the one of /mcp never.
if ! grep -q '^LERN_MCP_HANDSCHRIFT_TOKEN=' "$KONF/token.env"; then
  echo "LERN_MCP_HANDSCHRIFT_TOKEN=$(head -c 32 /dev/urandom | base64 | tr -d '+/=')" >> "$KONF/token.env"
fi

echo "== systemd-Dienste"
# Ein Pfad als ein Argument in ExecStart: systemd trennt an Leerzeichen, liest \ und " in
# Anführungszeichen als Escape und ersetzt % und $ selbst. Shell-Quoting hilft dort nicht.
unit_arg() {
  local bs='\' s=$1
  s=${s//"$bs"/"$bs$bs"}
  s=${s//'"'/"$bs\""}
  s=${s//'%'/'%%'}
  s=${s//'$'/'$$'}
  printf '"%s"' "$s"
}
[ -n "$NAME" ] || { echo "Tailscale DNSName leer." >&2; exit 1; }
MCP_BIN="$(unit_arg "$HOME/.local/bin/lern-mcp")"
LERN_BIN="$(unit_arg "$HOME/.local/bin/lern")"
VAULT_ARG="$(unit_arg "$VAULT")"
TOKEN_ARG="$(unit_arg "$KONF/token.env")"
NAME_ARG="$(unit_arg "$NAME")"

cat > "$UNITS/lern-mcp.service" <<EOF
[Unit]
Description=lern-mcp für claude.ai (Streamable HTTP)
After=network-online.target

[Service]
EnvironmentFile=$TOKEN_ARG
ExecStart=$MCP_BIN --vault $VAULT_ARG --http 127.0.0.1:$PORT --host $NAME_ARG
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
EOF

cat > "$UNITS/lern-sync.service" <<EOF
[Unit]
Description=Vault mit Git abgleichen (lern sync)

[Service]
Type=oneshot
ExecStart=$LERN_BIN sync --vault $VAULT_ARG
EOF

cat > "$UNITS/lern-sync.timer" <<EOF
[Unit]
Description=lern sync alle 5 Minuten

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now lern-mcp.service lern-sync.timer
systemctl --user restart lern-mcp.service   # nach einem Update die neue Fassung laden
# Ohne Linger laufen Benutzerdienste nur, solange jemand angemeldet ist.
sudo loginctl enable-linger "$USER"

echo "== Tailscale Funnel auf $FUNNEL"
sudo tailscale funnel --bg --https="$FUNNEL" "http://127.0.0.1:$PORT"
ADRESSE="https://$NAME$([ "$FUNNEL" = 443 ] || echo ":$FUNNEL")/mcp"

sleep 2
if curl -s -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$PORT/mcp" | grep -q 401; then
  echo "Server läuft (ohne Token: 401, wie es sein soll)."
else
  echo "Server antwortet nicht wie erwartet: journalctl --user -u lern-mcp"
fi

cat <<EOF

Fertig. Noch zwei Dinge von Hand:
1. Schreiben freigeben: die App auf diesem Rechner mit $VAULT öffnen, Einstellungen › MCP.
2. claude.ai › Einstellungen › Connectors › Add custom connector
     URL:              $ADRESSE
     Authentifizierung: Keine Anmeldung
     Request headers:  Authorization = Bearer <Token>
   Token anzeigen:  grep '^LERN_MCP_TOKEN=' $KONF/token.env | cut -d= -f2
EOF
