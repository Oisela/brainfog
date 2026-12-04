#!/usr/bin/env bash
# Starts the test build on a fresh test vault, so it never works on the real one.
# Testing now runs in developer mode on a test vault that stays: scripts/test-umgebung.sh. This
# script is only for the rare finished build.
#
#   scripts/testbuild-starten.sh          -> new test vault (lern testvault) in /mnt/daten/bau/testvault,
#                                            own XDG folders and app data: the installed app's
#                                            settings and remembered vault stay untouched
#   scripts/testbuild-starten.sh --echt   -> as before: the real vault and the installed app's
#                                            settings (needed for the stage with claude.ai)
#
# LERN_TESTBUILD and LERN_TESTVAULT override the default paths. Needs cargo for `lern testvault`.
set -euo pipefail
cd "$(dirname "$0")/.."

APP=${LERN_TESTBUILD:-/mnt/daten/bau/testbuild/lern-app}
VAULT=${LERN_TESTVAULT:-/mnt/daten/bau/testvault}
[ -x "$APP" ] || { echo "Testbuild nicht gefunden: $APP" >&2; exit 2; }

case "${1:-}" in
  --echt)
    echo "Achtung: Der Testbuild startet auf dem ECHTEN Vault, mit den Einstellungen der installierten App."
    exec "$APP"
    ;;
  "") ;;
  *) echo "Aufruf: $0 [--echt]" >&2; exit 2 ;;
esac

# Only a test vault may be replaced; anything else in that place stays as it is.
if [ -n "$(ls -A "$VAULT" 2>/dev/null)" ]; then
  grep -q '"test": true' "$VAULT/vault.json" 2>/dev/null \
    || { echo "$VAULT ist kein Test-Vault und wird nicht ersetzt." >&2; exit 2; }
  rm -rf "$VAULT"
fi
cargo run -q -p lern-cli --bin lern -- testvault "$VAULT" --vorlage docs/beispiel/vault

# Own XDG data and config: localStorage (the remembered vault) and app data of the test build stay
# apart from the installed app. XDG_RUNTIME_DIR stays, the desktop session lives there.
XDG="$VAULT-xdg"
rm -rf "$XDG"
mkdir -p "$XDG/daten" "$XDG/data" "$XDG/config" "$XDG/cache"
# The window reaches the desktop's keychain, so a key for the API tutor can be saved. The app keeps
# test runs (LERN_APP_DATEN is set) on the service "lernplattform-test" and never touches the real
# entry "lernplattform" (docs/TESTEN.md). An older build without that layer would use the real entry
# (on 11. 11. 2026 a test run replaced it), so it still gets a D-Bus address that points nowhere.
BUS=()
grep -qa 'lernplattform-test' "$APP" || {
  echo "Älterer Testbuild ohne eigenen Schlüsselbund-Eintrag: ohne Schlüsselbund gestartet." >&2
  BUS=(DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null/kein-bus)
}
echo "Testbuild startet auf dem Test-Vault $VAULT."
exec env "${BUS[@]}" LERN_VAULT="$VAULT" LERN_APP_DATEN="$XDG/daten" XDG_DATA_HOME="$XDG/data" \
  XDG_CONFIG_HOME="$XDG/config" XDG_CACHE_HOME="$XDG/cache" "$APP"
