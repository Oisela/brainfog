#!/usr/bin/env bash
# Release gate "Applet-Sandbox" (app/README.md): runs a built app binary in self-test mode and
# fails unless it exits with 0 AND the evidence file it wrote says ok. Linux runs under
# xvfb-run, because CI has no display. Used by ci.yml and release.yml.
#
#   scripts/sandbox-selbsttest.sh <binary> <nachweis.json>
#
# `.exe` is appended to <binary> if only that exists (Windows).
set -euo pipefail

if [ $# -ne 2 ]; then
  echo "Aufruf: $0 <binary> <nachweis.json>" >&2
  exit 2
fi
bin=$1
ziel=$2
if [ ! -f "$bin" ] && [ -f "$bin.exe" ]; then bin="$bin.exe"; fi
if [ ! -f "$bin" ]; then
  echo "Binary nicht gefunden: $bin" >&2
  exit 1
fi

# A stale file from an earlier run must never count as evidence.
rm -f "$ziel"
mkdir -p "$(dirname "$ziel")"

# The app has its own watchdog (120 s); this outer limit only catches a hanging webview process.
code=0
if [ "$(uname -s)" = "Linux" ]; then
  # No session bus: a test run must never reach the desktop's keychain (docs/TESTEN.md).
  DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null/kein-bus \
    timeout 300 xvfb-run -a "$bin" --sandbox-selbsttest "$ziel" || code=$?
else
  timeout 300 "$bin" --sandbox-selbsttest "$ziel" || code=$?
fi

if [ -f "$ziel" ]; then cat "$ziel"; fi
if [ "$code" -ne 0 ]; then
  echo "Selbsttest Applet-Sandbox fehlgeschlagen (Exit-Code $code)." >&2
  exit 1
fi
if [ ! -f "$ziel" ]; then
  echo "Selbsttest Applet-Sandbox: kein Nachweis geschrieben." >&2
  exit 1
fi
# Exit code 0 alone is not enough: the file must carry the verdict of this gate.
node -e '
  const n = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  if (n.gate !== "applet-sandbox" || n.ok !== true) process.exit(1);
' "$ziel" || {
  echo "Selbsttest Applet-Sandbox: Nachweis sagt nicht ok." >&2
  exit 1
}
echo "Selbsttest Applet-Sandbox bestanden."
