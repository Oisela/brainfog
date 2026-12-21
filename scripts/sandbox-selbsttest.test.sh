#!/usr/bin/env bash
# Selbsttest für scripts/sandbox-selbsttest.sh (Release-Gate-Invarianten ohne echte App-Binary).
set -euo pipefail

SKRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/sandbox-selbsttest.sh"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

# 1. Falsche Argumentzahl -> Exit 2
code=0
"$SKRIPT" >/dev/null 2>&1 || code=$?
[ "$code" -eq 2 ] || { echo "FEHLER: 0 Argumente ergaben Exit $code statt 2" >&2; exit 1; }

code=0
"$SKRIPT" nur-eins >/dev/null 2>&1 || code=$?
[ "$code" -eq 2 ] || { echo "FEHLER: 1 Argument ergab Exit $code statt 2" >&2; exit 1; }

# 2. Fehlende Binary -> Exit 1
if "$SKRIPT" "$TMP_DIR/gibt-es-nicht" "$TMP_DIR/out.json" >/dev/null 2>&1; then
  echo "FEHLER: fehlende Binary hätte fehlschlagen müssen" >&2
  exit 1
fi

# Hilfsfunktion: erzeugt eine Fake-Binary, die auf --sandbox-selbsttest <ziel> reagiert.
baue_fake() {
  local pfad="$1"
  local inhalt="$2"
  printf '#!/usr/bin/env bash\nset -euo pipefail\n%s\n' "$inhalt" > "$pfad"
  chmod +x "$pfad"
}

# 3. Veralteter Nachweis wird vor dem Lauf gelöscht: Binary schreibt nichts, Exit 0 -> MUSS fehlschlagen
NACHWEIS="$TMP_DIR/nachweis.json"
printf '{"gate":"applet-sandbox","ok":true}\n' > "$NACHWEIS"
baue_fake "$TMP_DIR/fake-nichts" 'exit 0'
if "$SKRIPT" "$TMP_DIR/fake-nichts" "$NACHWEIS" >/dev/null 2>&1; then
  echo "FEHLER: veralteter Nachweis hätte nicht zählen dürfen" >&2
  exit 1
fi
[ ! -f "$NACHWEIS" ] || { echo "FEHLER: alter Nachweis wurde nicht gelöscht" >&2; exit 1; }

# 4. Binary schreibt ok:true, aber Exit-Code != 0 -> MUSS fehlschlagen
baue_fake "$TMP_DIR/fake-exit1" 'printf "{\"gate\":\"applet-sandbox\",\"ok\":true}\n" > "$2"; exit 1'
if "$SKRIPT" "$TMP_DIR/fake-exit1" "$NACHWEIS" >/dev/null 2>&1; then
  echo "FEHLER: Exit-Code 1 der Binary hätte fehlschlagen müssen" >&2
  exit 1
fi

# 5. Binary schreibt ok:false -> MUSS fehlschlagen
baue_fake "$TMP_DIR/fake-notok" 'printf "{\"gate\":\"applet-sandbox\",\"ok\":false}\n" > "$2"'
if "$SKRIPT" "$TMP_DIR/fake-notok" "$NACHWEIS" >/dev/null 2>&1; then
  echo "FEHLER: ok:false im Nachweis hätte fehlschlagen müssen" >&2
  exit 1
fi

# 6. Binary schreibt falsches Gate -> MUSS fehlschlagen
baue_fake "$TMP_DIR/fake-gate" 'printf "{\"gate\":\"anderes\",\"ok\":true}\n" > "$2"'
if "$SKRIPT" "$TMP_DIR/fake-gate" "$NACHWEIS" >/dev/null 2>&1; then
  echo "FEHLER: falsches Gate im Nachweis hätte fehlschlagen müssen" >&2
  exit 1
fi

# 7. Binary schreibt kaputtes JSON -> MUSS fehlschlagen
baue_fake "$TMP_DIR/fake-json" 'printf "{kaputt\n" > "$2"'
if "$SKRIPT" "$TMP_DIR/fake-json" "$NACHWEIS" >/dev/null 2>&1; then
  echo "FEHLER: kaputtes JSON im Nachweis hätte fehlschlagen müssen" >&2
  exit 1
fi

# 8. Gültiger Lauf: Exit 0, gate=applet-sandbox, ok=true, und auf Linux kein Session-Bus
baue_fake "$TMP_DIR/fake-ok" '
[ "$1" = "--sandbox-selbsttest" ] || exit 9
if [ "$(uname -s)" = "Linux" ]; then
  [ "${DBUS_SESSION_BUS_ADDRESS:-}" = "unix:path=/dev/null/kein-bus" ] || exit 8
fi
printf "{\"gate\":\"applet-sandbox\",\"ok\":true}\n" > "$2"
'
"$SKRIPT" "$TMP_DIR/fake-ok" "$TMP_DIR/unter/nachweis.json" >/dev/null

echo "Selbsttest sandbox-selbsttest.sh erfolgreich."
exit 0
