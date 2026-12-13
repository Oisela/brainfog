#!/usr/bin/env bash
# Setzt CARGO_TARGET_DIR auf einen eigenen Ordner je Git-Arbeitskopie,
# damit parallele Builds sich nicht gegenseitig Testprogramme überschreiben.
#   eval "$(scripts/target-je-ordner.sh)"   # setzt CARGO_TARGET_DIR für die Shell
#   scripts/target-je-ordner.sh --pruefe   # warnt, falls Variable bei parallelen Kopien fehlt
#   scripts/target-je-ordner.sh --selbsttest
set -euo pipefail

SKRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"

selbsttest() {
  local tmp
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN

  local cfg_test="$tmp/cargo-config.toml"
  mkdir -p "$tmp/bau"
  cat > "$cfg_test" <<EOF
[build]
target-dir = "$tmp/bau/cargo-target"
EOF

  local r1="$tmp/repo1"
  mkdir -p "$r1"
  git -C "$r1" init -q
  git -C "$r1" config remote.origin.url "https://example.com/test-repo.git"

  # 1. Ausgabe für eval testen
  local out
  out="$(cd "$r1" && CARGO_CONFIG="$cfg_test" bash "$SKRIPT")"
  local erwartet="export CARGO_TARGET_DIR='$tmp/bau/target-repo1'"
  if [ "$out" != "$erwartet" ]; then
    echo "FEHLER Selbsttest 1: Erwartet '$erwartet', erhalten '$out'" >&2
    return 1
  fi

  # 2. --pruefe bei nur einer Arbeitskopie: keine Warnung (unset, leer, gesetzt)
  local pruef_out
  pruef_out="$(cd "$r1" && CARGO_CONFIG="$cfg_test" env -u CARGO_TARGET_DIR bash "$SKRIPT" --pruefe 2>&1)"
  if [ -n "$pruef_out" ]; then
    echo "FEHLER Selbsttest 2a: Unerwartete Warnung bei Einzelkopie (CARGO_TARGET_DIR unset): '$pruef_out'" >&2
    return 1
  fi
  pruef_out="$(cd "$r1" && CARGO_CONFIG="$cfg_test" CARGO_TARGET_DIR="" bash "$SKRIPT" --pruefe 2>&1)"
  if [ -n "$pruef_out" ]; then
    echo "FEHLER Selbsttest 2b: Unerwartete Warnung bei Einzelkopie (CARGO_TARGET_DIR leer): '$pruef_out'" >&2
    return 1
  fi
  pruef_out="$(cd "$r1" && CARGO_CONFIG="$cfg_test" CARGO_TARGET_DIR="$tmp/bau/target-repo1" bash "$SKRIPT" --pruefe 2>&1)"
  if [ -n "$pruef_out" ]; then
    echo "FEHLER Selbsttest 2c: Unerwartete Warnung bei Einzelkopie (CARGO_TARGET_DIR gesetzt): '$pruef_out'" >&2
    return 1
  fi

  # 3. Zweite Arbeitskopie anlegen
  local r2="$tmp/repo2"
  mkdir -p "$r2"
  git -C "$r2" init -q
  git -C "$r2" config remote.origin.url "https://example.com/test-repo.git"

  # --pruefe bei mehreren Arbeitskopien ohne CARGO_TARGET_DIR: Warnung erwartet
  pruef_out="$(cd "$r1" && CARGO_CONFIG="$cfg_test" env -u CARGO_TARGET_DIR bash "$SKRIPT" --pruefe 2>&1 || true)"
  if [[ "$pruef_out" != *"Warnung"* ]] || [[ "$pruef_out" != *"CARGO_TARGET_DIR"* ]]; then
    echo "FEHLER Selbsttest 3: Fehlende Warnung bei parallelen Kopien: '$pruef_out'" >&2
    return 1
  fi

  # 4. --pruefe bei gesetztem CARGO_TARGET_DIR: keine Warnung trotz paralleler Kopien
  pruef_out="$(cd "$r1" && CARGO_CONFIG="$cfg_test" CARGO_TARGET_DIR="$tmp/bau/target-repo1" bash "$SKRIPT" --pruefe 2>&1)"
  if [ -n "$pruef_out" ]; then
    echo "FEHLER Selbsttest 4: Warnung trotz gesetztem CARGO_TARGET_DIR: '$pruef_out'" >&2
    return 1
  fi

  # 5. Fehlendes target-dir in config.toml: ohne Wirkung
  cat > "$cfg_test" <<EOF
[build]
jobs = 4
EOF
  out="$(cd "$r1" && CARGO_CONFIG="$cfg_test" bash "$SKRIPT")"
  if [ -n "$out" ]; then
    echo "FEHLER Selbsttest 5: Sollte ohne target-dir leer sein, war: '$out'" >&2
    return 1
  fi

  # 6. Fehlende config.toml: ohne Wirkung
  out="$(cd "$r1" && CARGO_CONFIG="$tmp/fehlt.toml" bash "$SKRIPT")"
  if [ -n "$out" ]; then
    echo "FEHLER Selbsttest 6: Sollte bei fehlender Datei leer sein, war: '$out'" >&2
    return 1
  fi

  # 7. Außerhalb eines Git-Repositories: ohne Wirkung
  out="$(cd "$tmp" && CARGO_CONFIG="$cfg_test" bash "$SKRIPT")"
  if [ -n "$out" ]; then
    echo "FEHLER Selbsttest 7: Sollte ohne Git-Repo leer sein, war: '$out'" >&2
    return 1
  fi

  # 8. Unquotierte Angabe von target-dir (Kann-Befund 2)
  cat > "$cfg_test" <<EOF
[build]
target-dir = $tmp/bau/cargo-target
EOF
  out="$(cd "$r1" && CARGO_CONFIG="$cfg_test" bash "$SKRIPT")"
  if [ "$out" != "$erwartet" ]; then
    echo "FEHLER Selbsttest 8: Unquotiertes target-dir nicht erkannt: '$out'" >&2
    return 1
  fi

  # 9. Sonderzeichen im Ordnernamen: keine Shell-Injection bei eval
  local r3="$tmp/repo'\$(touch $tmp/pwned)\"x"
  mkdir -p "$r3"
  git -C "$r3" init -q
  out="$(cd "$r3" && CARGO_CONFIG="$cfg_test" bash "$SKRIPT")"
  local eval_res
  eval_res="$(eval "$out"; printf '%s' "$CARGO_TARGET_DIR")"
  if [ -e "$tmp/pwned" ] || [ "$eval_res" != "$tmp/bau/target-$(basename "$r3")" ]; then
    echo "FEHLER Selbsttest 9: Shell-Injection oder falsches Escaping: '$eval_res'" >&2
    return 1
  fi

  echo "Selbsttest erfolgreich."
}

if [ "${1:-}" = "--selbsttest" ]; then
  selbsttest
  exit 0
fi

cfg="${CARGO_CONFIG:-$HOME/.cargo/config.toml}"
[ -f "$cfg" ] || exit 0

target_dir="$(grep -E '^[[:space:]]*target-dir[[:space:]]*=' "$cfg" 2>/dev/null | head -n 1 | sed -E 's/^[[:space:]]*target-dir[[:space:]]*=[[:space:]]*["'\'']?([^"'\'';#[:space:]]+)["'\'']?.*/\1/' || true)"
[ -n "$target_dir" ] || exit 0

basis="$(dirname "$target_dir")"
[ -n "$basis" ] && [ "$basis" != "." ] || exit 0

toplevel="$(git rev-parse --show-toplevel 2>/dev/null || true)"
[ -n "$toplevel" ] || exit 0

ordnername="$(basename "$toplevel")"
ziel="${basis}/target-${ordnername}"

mehrere_arbeitskopien() {
  local wt_count
  wt_count="$(git -C "$toplevel" worktree list --porcelain 2>/dev/null | grep -c '^worktree ' || true)"
  if [ "$wt_count" -gt 1 ]; then
    return 0
  fi

  local remote
  remote="$(git -C "$toplevel" config --get remote.origin.url 2>/dev/null || true)"

  local such_ordner=( "$(dirname "$toplevel")" )
  if [ -d "$basis" ] && [ "$basis" != "$(dirname "$toplevel")" ]; then
    such_ordner+=( "$basis" )
  fi

  local parent dir r
  for parent in "${such_ordner[@]}"; do
    for dir in "$parent"/*; do
      [ -d "$dir" ] || continue
      [ "$dir" != "$toplevel" ] || continue
      [ -e "$dir/.git" ] || continue
      if [ -n "$remote" ]; then
        r="$(git -C "$dir" config --get remote.origin.url 2>/dev/null || true)"
        if [ "$r" = "$remote" ]; then
          return 0
        fi
      else
        if [ -f "$dir/Cargo.toml" ] && [ -f "$toplevel/Cargo.toml" ]; then
          return 0
        fi
      fi
    done
  done
  return 1
}

case "${1:-}" in
  --pruefe)
    if [ -z "${CARGO_TARGET_DIR:-}" ] && mehrere_arbeitskopien; then
      echo "Warnung: CARGO_TARGET_DIR ist nicht gesetzt ($ziel empfohlen)." >&2
      echo "  Mehrere Arbeitskopien teilen sich sonst ~/.cargo/config.toml (target-dir)." >&2
      echo "  Vor cargo ausführen: eval \"\$(scripts/target-je-ordner.sh)\"" >&2
    fi
    ;;
  *)
    printf "export CARGO_TARGET_DIR='%s'\n" "${ziel//\'/\'\\\'\'}"
    ;;
esac
