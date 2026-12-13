#!/usr/bin/env bash
# The test environment (docs/ABLAUF.md, "Test-Umgebung"): the app in developer mode (`tauri dev`,
# with the subscription tutor) on a test vault that stays, with its own XDG folders and app data.
# Vault and settings (connections, the remembered vault) survive a restart; only --frisch resets them.
# Next to the vault: the Datei-Vaults vault-a and vault-b, a second device (geraet2/) and two test sync
# commands (abgleich-ok.sh, abgleich-fehler.sh), see docs/TESTEN.md.
#
#   scripts/test-umgebung.sh              -> tauri dev --features abo-motor on <ort>/vault; what is missing
#                                            is made with `lern testvault` and `lern testvault-dateien`
#   scripts/test-umgebung.sh --frisch     -> first deletes everything, only if <ort>/vault is a test vault
#   scripts/test-umgebung.sh --geraet2    -> the second device: <ort>/geraet2/vault with its own settings
#   scripts/test-umgebung.sh --treiber    -> for the tester: debug build (abo-motor, frontend embedded) and
#                                            tauri-driver under Xvfb on the same vault and connections
#                                            (the UI's localStorage, e.g. the model, is its own there)
#   scripts/test-umgebung.sh --sichtbar   -> the guided test: as --treiber, but the window opens on the real
#                                            desktop, so the user watches and comments (docs/rollen/gefuehrter-test.md)
#   scripts/test-umgebung.sh --kaputte-formel -> sets LERN_TEST_KAPUTTE_FORMEL=1 (once breaks a tutor formula)
#   scripts/test-umgebung.sh --selbsttest -> checks the guards that keep a real vault untouched
#
# LERN_TEST_UMGEBUNG overrides the place (default /mnt/daten/bau/test-umgebung), LERN_TREIBER_PORT the
# first port tried for the driver (default 4444, the native driver takes the next one). There is no
# --echt: the real vault is never opened here. --treiber needs what scripts/ui-bilder.sh needs.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/bau/schonen.sh"
cd "$(dirname "$0")/.."
ORT=${LERN_TEST_UMGEBUNG:-/mnt/daten/bau/test-umgebung}

# Only a test vault may be used or deleted; anything else in that place stays as it is.
nur_testvault() {
  [ -z "$(ls -A "$1" 2>/dev/null)" ] || grep -qE '"test"[[:space:]]*:[[:space:]]*true' "$1/vault.json" 2>/dev/null \
    || { echo "$1 ist kein Test-Vault, Abbruch." >&2; return 2; }
}

# Deletes the environment in $1, but only with a test vault there: without vault.json nothing proves
# that xdg/ and the rest belong to a test environment.
frisch() {
  nur_testvault "$1/vault" || return
  if [ -e "$1/vault/vault.json" ]; then
    rm -rf "$1/vault" "$1/xdg" "$1/vault-a" "$1/vault-b" "$1/neu" "$1/geraet2" "$1"/abgleich-*.sh \
      "$1/umzug.sh" "$1/gedaechtnis-origin.git"
    echo "Test-Vault und Einstellungen zurückgesetzt."
  else
    echo "In $1 liegt kein Test-Vault, nichts gelöscht."
  fi
}

# Makes the vault $1 a Git repo with the local bare remote $2 as origin, so the sync of the memory
# runs green (test 1, 3). Each device gets its own remote: the copy on device 2 holds logs written under
# the device name of device 1, and a shared history would replace the real ones of device 1.
gedaechtnis_git() {
  local g=(git -C "$1")
  git init -q --bare -b main "$2"
  "${g[@]}" init -q -b main
  "${g[@]}" config user.name Test-Umgebung
  "${g[@]}" config user.email test@example.invalid
  "${g[@]}" config commit.gpgsign false
  "${g[@]}" remote add origin "$2"
  # As `lern init` writes it (vault.rs, VAULT_GITIGNORE); vaults from before 0.5 lack it.
  [ -e "$1/.gitignore" ] || printf '.lern/\nquellen/dateien/\n*.pdf\n' >"$1/.gitignore"
  "${g[@]}" add -A
  "${g[@]}" commit -q -m "Test-Vault"
  "${g[@]}" push -q -u origin main
}

selbsttest() {
  local t
  t=$(mktemp -d)
  trap 'rm -rf "$t"' RETURN
  nur_testvault "$t/fehlt" && nur_testvault "$t" || { echo "Selbsttest: leerer Ordner abgelehnt" >&2; return 1; }
  echo '{"test": true}' >"$t/vault.json"
  nur_testvault "$t" || { echo "Selbsttest: Test-Vault abgelehnt" >&2; return 1; }
  echo '{"test":true}' >"$t/vault.json"
  nur_testvault "$t" || { echo "Selbsttest: kompakter Test-Vault abgelehnt" >&2; return 1; }
  echo '{"id": "x"}' >"$t/vault.json"
  ! nur_testvault "$t" 2>/dev/null || { echo "Selbsttest: echter Vault angenommen" >&2; return 1; }
  mkdir -p "$t/ort/xdg" "$t/ort/vault"
  frisch "$t/ort" >/dev/null
  [ -d "$t/ort/xdg" ] || { echo "Selbsttest: --frisch löscht xdg ohne vault.json" >&2; return 1; }
  echo '{"test": true}' >"$t/ort/vault/vault.json"
  mkdir -p "$t/ort/vault-a"
  frisch "$t/ort" >/dev/null
  [ ! -e "$t/ort/xdg" ] && [ ! -e "$t/ort/vault-a" ] || { echo "Selbsttest: --frisch lässt etwas liegen" >&2; return 1; }
  # Two devices with their own remote: the log of device 1 stays its own, .lern/ stays ignored.
  mkdir -p "$t/g1/logs" "$t/g1/.lern" "$t/g2/logs"
  echo echt >"$t/g1/logs/testvault.jsonl"
  echo nachgebaut >"$t/g2/logs/testvault.jsonl"
  echo eins >"$t/g1/.lern/geraet"
  { gedaechtnis_git "$t/g1" "$t/g1.git" && gedaechtnis_git "$t/g2" "$t/g2.git" \
    && git -C "$t/g2" push -q && git -C "$t/g1" pull -q \
    && [ "$(cat "$t/g1/logs/testvault.jsonl")" = echt ] && [ -z "$(git -C "$t/g1" status --porcelain)" ] \
    && ! git -C "$t/g1" ls-files --error-unmatch .lern/geraet 2>/dev/null; } \
    || { echo "Selbsttest: Gedächtnis-Git der zwei Geräte gleicht nicht ab" >&2; return 1; }
  echo "Selbsttest bestanden."
}

FRISCH=""
TREIBER=""
SICHTBAR=""
KAPUTTE_FORMEL=""
GERAET="$ORT"
for a in "$@"; do
  case "$a" in
    --frisch) FRISCH=1 ;;
    --treiber) TREIBER=1 ;;
    --sichtbar) TREIBER=1 SICHTBAR=1 ;;
    --geraet2) GERAET="$ORT/geraet2" ;;
    --kaputte-formel) KAPUTTE_FORMEL=1 ;;
    --selbsttest) selbsttest; exit ;;
    *) echo "Aufruf: $0 [--frisch] [--geraet2] [--treiber|--sichtbar] [--kaputte-formel] | --selbsttest" >&2; exit 2 ;;
  esac
done
[ -d app/node_modules ] || { echo "In app/ fehlt npm ci." >&2; exit 2; }
VAULT="$GERAET/vault"
XDG="$GERAET/xdg"

nur_testvault "$ORT/vault"
nur_testvault "$VAULT"
[ -z "$FRISCH" ] || frisch "$ORT"
lern() { cargo run -q -p lern-cli --bin lern -- "$@"; }
[ -e "$ORT/vault/vault.json" ] || lern testvault "$ORT/vault" --vorlage docs/beispiel/vault
# An environment from before 0.5 keeps its vault and only gets the Datei-Vaults.
[ -e "$ORT/vault-a" ] || lern testvault-dateien "$ORT" --vault "$ORT/vault"
# Test sync commands in place of Google Drive: one brings a file into Vault A, one fails.
cat <<'EOF' >"$ORT/abgleich-ok.sh"
#!/bin/sh
# Brings "Blatt 5.pdf" into Vault A once, as Google Drive would.
DIR="$(dirname "$0")"
[ -e "$DIR/vault-a/00_Inbox/Blatt 5.pdf" ] || cp "$DIR/neu/Blatt 5.pdf" "$DIR/vault-a/00_Inbox/"
EOF
printf '#!/bin/sh\necho "Google Drive nicht erreichbar (Test)" >&2\nexit 1\n' >"$ORT/abgleich-fehler.sh"
chmod +x "$ORT/abgleich-ok.sh" "$ORT/abgleich-fehler.sh"
# The memory syncs over Git; a local bare remote next to each vault keeps that step green.
for g in "$ORT/vault" "$VAULT"; do
  [ ! -e "$g/vault.json" ] || [ -d "$g/.git" ] || gedaechtnis_git "$g" "$(dirname "$g")/gedaechtnis-origin.git"
done
# The app syncs on start; without this it would start the real Google Drive service.
lern dateien --vault "$VAULT" drive-befehl "$ORT/abgleich-ok.sh" >/dev/null
mkdir -p "$XDG/daten" "$XDG/data" "$XDG/config" "$XDG/cache"

# Own XDG data and config and app data: localStorage and verbindungen.json stay apart from the
# installed app. LERN_APP_DATEN also keeps the API key on the keychain's service "lernplattform-test",
# never on the real entry (docs/TESTEN.md, "Schlüsselbund"); so the bus stays open and a key saved
# here is still there after a restart. XDG_RUNTIME_DIR stays, the desktop session lives there.
UMGEBUNG=(LERN_VAULT="$VAULT" LERN_APP_DATEN="$XDG/daten" XDG_DATA_HOME="$XDG/data"
  XDG_CONFIG_HOME="$XDG/config" XDG_CACHE_HOME="$XDG/cache")
if [[ -n "$KAPUTTE_FORMEL" ]]; then
  UMGEBUNG+=(LERN_TEST_KAPUTTE_FORMEL=1)
fi

# The app finds lern-mcp next to itself first, else in the PATH (app/src-tauri/src/bruecke.rs),
# where an old one may lie; `tauri dev` does not build it. So the subscription tutor gets this build.
ZIEL=$(cargo metadata --format-version 1 --no-deps --manifest-path app/src-tauri/Cargo.toml \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).target_directory))')
echo "Baue lern-mcp neben die App …"
cargo build -q -p lern-mcp --target-dir "$ZIEL"

if [ -z "$TREIBER" ]; then
  echo "Entwicklermodus auf dem Test-Vault $VAULT (Einstellungen in $XDG)."
  cd app
  exec env "${UMGEBUNG[@]}" npm run tauri dev -- --features abo-motor
fi

command -v tauri-driver >/dev/null || { echo "tauri-driver fehlt: cargo install tauri-driver --locked" >&2; exit 2; }
[ -n "$SICHTBAR" ] || command -v xvfb-run >/dev/null || { echo "xvfb-run fehlt: sudo apt install xvfb" >&2; exit 2; }
WK=$(command -v WebKitWebDriver || true)
[ -n "$WK" ] || WK="$HOME/.cache/lern-ui-bilder/$(dpkg-query -W -f='${Version}' libwebkit2gtk-4.1-0 2>/dev/null)/WebKitWebDriver"
[ -x "$WK" ] || { echo "WebKitWebDriver fehlt: einmal scripts/ui-bilder.sh laufen lassen (holt ihn ohne sudo)." >&2; exit 2; }

# tauri-driver starts the app itself, so it cannot attach to a running `tauri dev`: a debug build with
# the frontend embedded, as in ui-bilder.sh, copied so a later `tauri dev` does not replace it.
echo "Baue den Debug-Build mit Abo-Motor für den Treiber …"
(cd app && npm run tauri -- build --debug --no-bundle --features abo-motor)
APP="$ORT/lern-app-treiber"
cp "$ZIEL/debug/lern-app" "$APP"
cp "$ZIEL/debug/lern-mcp" "$ORT/lern-mcp"

frei() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
PORT=${LERN_TREIBER_PORT:-4444}
until frei "$PORT" && frei $((PORT + 1)); do PORT=$((PORT + 2)); done

cat <<EOF
Treiber: http://127.0.0.1:$PORT (Strg+C beendet Treiber, App und Xvfb)
App:     $APP
Sitzung: curl -s -X POST http://127.0.0.1:$PORT/session -H 'content-type: application/json' \\
           -d '{"capabilities":{"alwaysMatch":{"tauri:options":{"application":"$APP"}}}}'
EOF
TREIBER_UMGEBUNG=(GDK_BACKEND=x11 "${UMGEBUNG[@]}" NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost)
TREIBER_BEFEHL=(tauri-driver --port "$PORT" --native-port $((PORT + 1)) --native-driver "$WK")
# Guided test: no Xvfb, the window opens on the user's screen. X11 as in the hidden run, so the
# driver can also move the window (Wayland lets no app place itself).
[ -z "$SICHTBAR" ] || exec env "${TREIBER_UMGEBUNG[@]}" "${TREIBER_BEFEHL[@]}"
# WAYLAND_DISPLAY unset and GDK on X11: otherwise the window would open on the real desktop.
exec env -u WAYLAND_DISPLAY "${TREIBER_UMGEBUNG[@]}" xvfb-run -a -s "-screen 0 2000x1100x24" "${TREIBER_BEFEHL[@]}"
