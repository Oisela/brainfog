#!/usr/bin/env bash
# Linux release from this PC (13. 11.): builds and signs the AppImage exactly like the
# former Linux job of release.yml and puts it, with its latest.json, into the public repo
# Oisela/lernplattform-releases. GitHub builds nothing for Linux any more; Windows is added later
# by hand (release.yml, workflow_dispatch). docs/RELEASES.md, "Der Weg eines Releases".
#
#   scripts/release-lokal.sh <version> [--trocken]            build, upload as draft (to test)
#   scripts/release-lokal.sh <version> --veroeffentlichen     make that draft public, builds nothing
#
# --trocken does everything up to the first write on GitHub. Run it in a clean checkout of the
# tag v<version>. The signing key stays in ~/.tauri and only reaches the bundler's environment.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/bau/schonen.sh"

REPO_REL=Oisela/lernplattform-releases
KEY=${TAURI_KEY_DATEI:-$HOME/.tauri/lernplattform-updater.key}
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

ver=${1:-}
shift || true
oeffentlich=0
trocken=0
for a in "$@"; do
  case "$a" in
    --veroeffentlichen) oeffentlich=1 ;;
    --trocken) trocken=1 ;;
    *) echo "Unbekannt: $a" >&2; exit 2 ;;
  esac
done
[[ "$ver" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || {
  echo "Aufruf: $0 <version> [--trocken] [--veroeffentlichen]  (version wie 0.4.12)" >&2
  exit 2
}
tag="v$ver"
fehler() { echo "✗ $*" >&2; exit 1; }
schreibe() { if [ "$trocken" = 1 ]; then echo "(trocken) würde: $*"; else "$@"; fi; }

# The release as GitHub has it: "draft", "public" or "none".
zustand() {
  gh release view "$tag" --repo "$REPO_REL" --json isDraft -q 'if .isDraft then "draft" else "public" end' 2>/dev/null ||
    echo none
}

[ "$(gh api "repos/$REPO_REL" -q .permissions.push)" = true ] || fehler "gh darf nicht nach $REPO_REL schreiben"

if [ "$oeffentlich" = 1 ]; then
  [ "$(zustand)" = draft ] || fehler "$tag ist kein Entwurf in $REPO_REL (zuerst ohne --veroeffentlichen bauen)"
  namen=$(gh release view "$tag" --repo "$REPO_REL" --json assets -q '.assets[].name')
  for muster in '\.AppImage$' '\.AppImage\.sig$' '^latest\.json$'; do
    grep -qE "$muster" <<<"$namen" || fehler "Im Entwurf $tag fehlt eine Datei ($muster)"
  done
  # Only now does /releases/latest/download/latest.json point at the new version.
  schreibe gh release edit "$tag" --repo "$REPO_REL" --draft=false --latest
  [ "$trocken" = 1 ] || echo "✓ $tag veröffentlicht"
  exit 0
fi

cd "$ROOT"
[ -z "$(git status --porcelain)" ] || fehler "Arbeitskopie nicht sauber (git status)"
[ "$(node -p "require('./app/package.json').version")" = "$ver" ] || fehler "app/package.json hat nicht Version $ver"
if [ "$(git rev-parse -q --verify "refs/tags/$tag^{commit}" || true)" != "$(git rev-parse HEAD)" ]; then
  [ "$trocken" = 1 ] || fehler "HEAD ist nicht der Commit von Tag $tag"
  echo "Hinweis (trocken): HEAD ist nicht der Commit von Tag $tag"
fi
[ "$(zustand)" != public ] || fehler "$tag ist schon veröffentlicht; ein öffentliches Release wird nie überschrieben"
[ -r "$KEY" ] || fehler "Signier-Schlüssel fehlt: $KEY"

# Own target folder per checkout: a parallel build must not swap the binary that gets bundled.
eval "$(scripts/target-je-ordner.sh)"
start=$(date +%s)
(cd app && npm ci)
cargo metadata --locked --manifest-path app/src-tauri/Cargo.toml --format-version 1 >/dev/null
node scripts/lern-mcp-bauen.mjs
# Word list of the writing coach (0.8.30): bundled as resource `wortliste/` (tauri.wortliste.json);
# the build fails if the files are missing, so no release goes out without it.
scripts/wortliste/laden.sh --nach app/src-tauri/binaries/wortliste
(
  cd app
  TAURI_SIGNING_PRIVATE_KEY=$(cat "$KEY") TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" \
    npm run tauri build -- --bundles appimage --features abo-motor \
    --config src-tauri/tauri.auslieferung.json --config src-tauri/tauri.release.json \
    --config src-tauri/tauri.wortliste.json -- --locked
)
ziel=$(cargo metadata --format-version 1 --no-deps --manifest-path app/src-tauri/Cargo.toml | jq -r .target_directory)
test -f "$ziel/release/lern-mcp" || fehler "lern-mcp fehlt neben der App (externalBin)"
appimage=$(ls "$ziel/release/bundle/appimage/"*"_${ver}_"*.AppImage)
[ -s "$appimage.sig" ] || fehler "Signatur fehlt: $appimage.sig"
echo "Bau fertig nach $(($(date +%s) - start)) s: $appimage"

arbeit=$(mktemp -d)
trap 'rm -rf "$arbeit"' EXIT

# Release gate "Applet-Sandbox" (app/README.md), judged like the publish job before:
# passed, or only the known findings of scripts/sandbox-bekannt.json (they go into the notes).
notizen="Installer für Linux (.AppImage); Windows (.exe) kommt dazu, wenn es gebaut wird."
scripts/sandbox-selbsttest.sh "$ziel/release/lern-app" "$arbeit/nachweis.json" || true
code=0
node scripts/sandbox-bekannt.mjs "$arbeit/nachweis.json" linux >"$arbeit/urteil.txt" || code=$?
cat "$arbeit/urteil.txt"
case "$code" in
  0) ;;
  10) notizen="$notizen"$'\n\n'$(sed 's/^::warning:://' "$arbeit/urteil.txt") ;;
  *) fehler "Kein Release: Sandbox-Selbsttest (Linux) nicht bestanden" ;;
esac

# Checked again: the build took minutes, and a public release is never overwritten.
jetzt=$(zustand)
case "$jetzt" in
  none | draft) ;;
  *) fehler "$tag ist inzwischen veröffentlicht; nichts hochgeladen" ;;
esac
# A Windows entry of this same release (built first) stays in latest.json. Download only if the
# asset is there, without swallowing errors: a failed download would drop that entry.
# (Names captured first: `grep -q` under pipefail could fail on gh's broken pipe.)
namen=""
[ "$jetzt" = none ] || namen=$(gh release view "$tag" --repo "$REPO_REL" --json assets -q '.assets[].name')
if grep -qx latest.json <<<"$namen"; then
  gh release download "$tag" --repo "$REPO_REL" -p latest.json -O "$arbeit/alt.json"
fi
url="https://github.com/$REPO_REL/releases/download/$tag/$(basename "$appimage")"
node scripts/latest-json.mjs "$arbeit/latest.json" "$ver" "$notizen" \
  linux-x86_64,linux-x86_64-appimage "$url" "$appimage.sig" "$arbeit/alt.json"
cat "$arbeit/latest.json"

if [ "$jetzt" = none ]; then
  # The tag is created in the releases repo on publishing, on its own main (it lacks our commits).
  schreibe gh release create "$tag" --repo "$REPO_REL" --draft --target main \
    --title "Lernplattform $tag" --notes "$notizen"
fi
schreibe gh release upload "$tag" --repo "$REPO_REL" --clobber "$appimage" "$appimage.sig" "$arbeit/latest.json"
[ "$trocken" = 1 ] || echo "✓ $tag als Entwurf in $REPO_REL. Zum Testen: AppImage von der Entwurfsseite laden. Veröffentlichen: $0 $ver --veroeffentlichen"
