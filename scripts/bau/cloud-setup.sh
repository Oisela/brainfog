#!/usr/bin/env bash
# Setup script for a cloud build environment (Claude Code on the web, Codex Cloud; docs/ABLAUF.md
# "Cloud-Bauer"). Installs Tauri system packages, LLD and WebKitWebDriver when apt-get works,
# sets shell defaults for smaller builds, and installs Rust (rustup, rustfmt, clippy)
# into $HOME/.cargo without root if cargo is missing. Keeps going if apt-get fails and prints tool status.
# Under sudo, Rust goes to $SUDO_USER's home and stays owned by that user.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

apt_ok=0
webdriver_ok=0
privileged=()
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  privileged=(sudo -n)
fi
if command -v apt-get >/dev/null 2>&1 \
  && "${privileged[@]}" apt-get update \
  && "${privileged[@]}" apt-get install -y lld xvfb libwebkit2gtk-4.1-dev libgtk-3-dev \
    librsvg2-dev libayatana-appindicator3-dev libasound2-dev libssl-dev libxdo-dev; then
  apt_ok=1
  # WebKitWebDriver for the UI geometry check (package name varies by Ubuntu/Debian release).
  if "${privileged[@]}" apt-get install -y webkit2gtk-driver \
    || "${privileged[@]}" apt-get install -y webkitgtk-webdriver; then
    webdriver_ok=1
  fi
fi

# Reserve the path exclusively before allocating space. Existing swap files belong to the host.
if { [ "$(id -u)" -ne 0 ] && ! sudo -n true 2>/dev/null; } \
  || ! command -v swapon >/dev/null 2>&1 \
  || ! "${privileged[@]}" bash -c '
    set -u
    swapfile=/swapfile
    if [ -e "$swapfile" ] || [ -L "$swapfile" ]; then
      exit 0
    fi
    (umask 077; set -C; : > "$swapfile") || exit 1
    if fallocate -l 8G "$swapfile" && mkswap "$swapfile" && swapon "$swapfile"; then
      exit 0
    fi
    rm -f -- "$swapfile"
    exit 1
  '; then
  echo "Swap nicht erlaubt oder nicht verfügbar."
fi

# Started with sudo: Rust belongs to the calling user, not root (rustup lives in that user's PATH).
sudo_user=""
if [ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != "root" ]; then
  sudo_user="$SUDO_USER"
  HOME="$(getent passwd "$sudo_user" | cut -d: -f6)"
  export HOME
fi

export PATH="$HOME/.cargo/bin:$PATH"

repo_root="."
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  cand="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." 2>/dev/null && pwd || true)"
  [ -f "$cand/Cargo.toml" ] && repo_root="$cand"
fi

toolchain="stable"
for dir in "." "$repo_root"; do
  if [ -f "$dir/rust-toolchain.toml" ]; then
    parsed="$(sed -n 's/^[[:space:]]*channel[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' "$dir/rust-toolchain.toml" | head -n1)"
    [ -n "$parsed" ] && toolchain="$parsed"
    break
  elif [ -f "$dir/rust-toolchain" ]; then
    parsed="$(grep -v '^[[:space:]]*#' "$dir/rust-toolchain" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' | grep -v '^$' | head -n1 || true)"
    [ -n "$parsed" ] && toolchain="$parsed"
    break
  fi
done

if ! cargo --version >/dev/null 2>&1; then
  if command -v rustup >/dev/null 2>&1; then
    rustup toolchain install "$toolchain" --profile minimal --component rustfmt --component clippy || true
    rustup default "$toolchain" || true
  elif command -v curl >/dev/null 2>&1; then
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
      | sh -s -- -y --profile minimal --default-toolchain "$toolchain" --component rustfmt --component clippy || true
  else
    echo "cargo fehlt und weder rustup noch curl gefunden: Rust konnte nicht installiert werden." >&2
  fi
elif command -v rustup >/dev/null 2>&1; then
  rustup component add rustfmt clippy || true
fi

if [ -d "$HOME/.cargo/bin" ]; then
  path_line='export PATH="$HOME/.cargo/bin:$PATH"'
  for rc in "$HOME/.profile" "$HOME/.bashrc"; do
    if [ ! -f "$rc" ] || ! grep -Eq '(\$HOME/\.cargo/bin|\.cargo/env)' "$rc"; then
      printf '\n%s\n' "$path_line" >> "$rc"
    fi
  done
fi

for rc in "$HOME/.profile" "$HOME/.bashrc"; do
  if ! grep -Fxq '# Brainfog cloud build settings' "$rc" 2>/dev/null; then
    cat >> "$rc" <<'EOF'

# Brainfog cloud build settings
export CARGO_BUILD_JOBS=1
export CARGO_INCREMENTAL=0
export CARGO_PROFILE_DEV_DEBUG=0
export CARGO_PROFILE_TEST_DEBUG=0
export RUST_TEST_THREADS=2
if command -v ld.lld >/dev/null 2>&1; then
  case " ${RUSTFLAGS:-} " in
    *-fuse-ld=*) ;;
    *) export RUSTFLAGS="${RUSTFLAGS:+$RUSTFLAGS }-C link-arg=-fuse-ld=lld" ;;
  esac
fi
EOF
  fi
done

if [ -n "$sudo_user" ]; then
  for f in "$HOME/.cargo" "$HOME/.rustup" "$HOME/.profile" "$HOME/.bashrc"; do
    if [ -e "$f" ]; then chown -R "$sudo_user:" "$f"; fi
  done
fi

tool_status() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then
    echo "$name: vorhanden"
  else
    echo "$name: fehlt"
  fi
}

tool_status cargo cargo --version
tool_status rustfmt rustfmt --version
tool_status clippy cargo clippy --version
tool_status node node --version
tool_status gh gh --version

if [ "$apt_ok" -eq 0 ]; then
  echo "apt-get fehlgeschlagen: Tauri-Systempakete und WebKitWebDriver fehlen -> App bauen und UI-Geometrie gehen hier nicht; lern-core, lern-cli und lern-mcp gehen trotzdem."
elif [ "$webdriver_ok" -eq 0 ]; then
  echo "WebKitWebDriver nicht gefunden: Der letzte Schritt von scripts/bau/pruefe-alles.sh (UI-Geometrie) scheitert hier; im PR sagen, die Runner prüfen ihn."
fi

cargo --version >/dev/null 2>&1
