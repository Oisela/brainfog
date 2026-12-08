#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
setup_home="$HOME"
if [ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
  setup_home="$(getent passwd "$SUDO_USER" | cut -d: -f6)"
fi
target="${CARGO_TARGET_DIR:-$repo_root/target}"
mkdir -p "$target"
target="$(cd "$target" && pwd -P)"
case "$(stat -f -c %T "$target")" in
  tmpfs|ramfs) printf 'Cargo-Ziel liegt im RAM: %s\n' "$target" >&2; exit 1 ;;
esac
df -h "$target"
"$repo_root/scripts/bau/cloud-setup.sh"
for rc in "$setup_home/.profile" "$setup_home/.bashrc"; do
  line="$(printf 'export CARGO_TARGET_DIR=%q' "$target")"
  if [ ! -f "$rc" ] || ! grep -Fxq "$line" "$rc"; then
    [ -f "$rc" ] && sed -i '/^# Brainfog cloud Cargo target$/{N;d;}' "$rc"
    printf '\n# Brainfog cloud Cargo target\n%s\n' "$line" >> "$rc"
  fi
  if [ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
    chown "$SUDO_USER:" "$rc" "$target"
  fi
done

# Match the distribution and checksum pinned by ort-sys 2.0.0-rc.15.
if [ "$(uname -s):$(uname -m)" != Linux:x86_64 ] ||
  ! grep -A1 '^name = "ort-sys"$' "$repo_root/Cargo.lock" |
    grep -Fxq 'version = "2.0.0-rc.15"'; then
  exit 0
fi

sha=02aac0d3b4927026292088986d7a377c657c88761b1c068be217a67b35447678
cache="${ORT_CACHE_DIR:-${XDG_CACHE_HOME:-$setup_home/.cache/ort.pyke.io}}"
parent="$cache/dfbin/x86_64-unknown-linux-gnu"
destination="$parent/$sha"
if [ ! -s "$destination/libonnxruntime.a" ]; then
  sudo_owner=""
  if [ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
    sudo_owner="$SUDO_USER"
    if [ "$cache" = "$setup_home/.cache/ort.pyke.io" ] && [ ! -d "$setup_home/.cache" ]; then
      mkdir -p "$setup_home/.cache"
      chown "$sudo_owner:" "$setup_home/.cache"
    fi
  fi
  mkdir -p "$parent"
  if [ -n "$sudo_owner" ]; then
    [ -d "$cache/dfbin" ] && chown -R "$sudo_owner:" "$cache/dfbin"
    chown "$sudo_owner:" "$cache" 2>/dev/null || true
    touch "$parent/.lock"
    chown "$sudo_owner:" "$parent/.lock"
  fi
  (
    flock 9
    if [ -s "$destination/libonnxruntime.a" ]; then
      exit 0
    fi
    staging="$(mktemp -d "$parent/.ort.XXXXXXXX")"
    trap 'rm -rf -- "$staging"' EXIT
    curl -fsSL --retry 2 -o "$staging/ort.tar.lzma2" \
      'https://cdn.pyke.io/0/pyke:ort-rs/ms@1.31.0/x86_64-unknown-linux-gnu.tar.lzma2'
    printf '%s  %s\n' "$sha" "$staging/ort.tar.lzma2" | sha256sum --check --status
    mkdir "$staging/unpacked"
    xz --format=raw --lzma2=dict=64MiB -dc "$staging/ort.tar.lzma2" |
      tar -xf - -C "$staging/unpacked"
    test -s "$staging/unpacked/libonnxruntime.a"
    if [ -n "$sudo_owner" ]; then
      chown -R "$sudo_owner:" "$staging/unpacked"
    fi
    if [ -e "$destination" ] || [ -L "$destination" ]; then
      mv -- "$destination" "$staging/stale"
    fi
    mv -Tn -- "$staging/unpacked" "$destination"
  ) 9>"$parent/.lock"
fi
[[ -r "$destination/libonnxruntime.a" && -s "$destination/libonnxruntime.a" ]]
printf 'ONNX Runtime: vorhanden\n'
