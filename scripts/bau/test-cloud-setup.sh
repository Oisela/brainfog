#!/usr/bin/env bash
# Self-test for scripts/bau/cloud-setup.sh using temporary HOME and PATH (no system changes, no sudo).
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
script="$repo_root/scripts/bau/cloud-setup.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Minimal PATH containing only core utilities so host cargo/rustup/node/gh/apt-get are hidden.
setup_fake_bin() {
  local bin_dir="$1"
  mkdir -p "$bin_dir"
  for cmd in bash sh sed grep head tail cat mkdir chmod dirname basename env tr id cut; do
    local p
    p="$(command -v "$cmd")"
    ln -sf "$p" "$bin_dir/$cmd"
  done
}

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

assert_contains() {
  local haystack="$1" needle="$2" label="$3"
  if ! printf '%s\n' "$haystack" | grep -Fq -- "$needle"; then
    fail "$label: expected '$needle' in output:\n$haystack"
  fi
}

# --- Case 1: cargo missing + apt-get fails (read-only / no root) ---
c1="$tmp/case1"
mkdir -p "$c1/home" "$c1/bin" "$c1/work"
setup_fake_bin "$c1/bin"

cat > "$c1/bin/apt-get" <<'EOF'
#!/usr/bin/env bash
echo "E: List directory /var/lib/apt/lists/partial is missing. - Acquire (30: Read-only file system)" >&2
exit 100
EOF
chmod +x "$c1/bin/apt-get"

# Fake curl returns a fake rustup-init script that records its args and installs fake cargo/rustfmt.
cat > "$c1/bin/curl" <<'EOF'
#!/usr/bin/env bash
cat <<'INIT'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" > "$HOME/rustup-args.txt"
mkdir -p "$HOME/.cargo/bin"
cat > "$HOME/.cargo/bin/cargo" <<'CARGO'
#!/usr/bin/env bash
if [ "${1:-}" = "--version" ]; then echo "cargo 1.80.0"; exit 0; fi
if [ "${1:-}" = "clippy" ] && [ "${2:-}" = "--version" ]; then echo "clippy 0.1.80"; exit 0; fi
exit 0
CARGO
cat > "$HOME/.cargo/bin/rustfmt" <<'FMT'
#!/usr/bin/env bash
echo "rustfmt 1.8.0"
FMT
chmod +x "$HOME/.cargo/bin/cargo" "$HOME/.cargo/bin/rustfmt"
INIT
EOF
chmod +x "$c1/bin/curl"

out1="$(cd "$c1/work" && env -i HOME="$c1/home" PATH="$c1/bin" bash "$script" 2>&1)"
assert_contains "$out1" "cargo: vorhanden" "case1 cargo"
assert_contains "$out1" "rustfmt: vorhanden" "case1 rustfmt"
assert_contains "$out1" "clippy: vorhanden" "case1 clippy"
assert_contains "$out1" "node: fehlt" "case1 node"
assert_contains "$out1" "gh: fehlt" "case1 gh"
assert_contains "$out1" "App bauen" "case1 apt hint app"
assert_contains "$out1" "UI-Geometrie" "case1 apt hint ui"
assert_contains "$out1" "lern-core" "case1 apt hint core"
assert_contains "$out1" "lern-cli" "case1 apt hint cli"
assert_contains "$out1" "lern-mcp" "case1 apt hint mcp"

args1="$(cat "$c1/home/rustup-args.txt")"
assert_contains "$args1" "--default-toolchain stable" "case1 default toolchain"
assert_contains "$args1" "rustfmt" "case1 rustfmt component"
assert_contains "$args1" "clippy" "case1 clippy component"

# A fresh login shell must find cargo on PATH.
found_cargo="$(env -i HOME="$c1/home" PATH="$c1/bin" bash -lc 'command -v cargo')"
[ "$found_cargo" = "$c1/home/.cargo/bin/cargo" ] || fail "case1 login shell PATH: got '$found_cargo'"

# --- Case 2: rust-toolchain.toml sets the toolchain channel ---
c2="$tmp/case2"
mkdir -p "$c2/home" "$c2/bin" "$c2/work"
cp -a "$c1/bin/." "$c2/bin/"
cat > "$c2/work/rust-toolchain.toml" <<'EOF'
[toolchain]
channel = "1.82.0"
EOF

out2="$(cd "$c2/work" && env -i HOME="$c2/home" PATH="$c2/bin" bash "$script" 2>&1)"
args2="$(cat "$c2/home/rustup-args.txt")"
assert_contains "$args2" "--default-toolchain 1.82.0" "case2 toolchain from toml"
assert_contains "$out2" "cargo: vorhanden" "case2 cargo"

# --- Case 3: apt-get succeeds except WebKitWebDriver; cargo/rustup/node/gh already present ---
c3="$tmp/case3"
mkdir -p "$c3/home" "$c3/bin" "$c3/work"
setup_fake_bin "$c3/bin"

cat > "$c3/bin/apt-get" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$HOME/apt-calls.txt"
for arg in "$@"; do
  case "$arg" in
    webkit2gtk-driver|webkitgtk-webdriver) exit 100 ;;
  esac
done
exit 0
EOF
cat > "$c3/bin/cargo" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
cat > "$c3/bin/rustfmt" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
cat > "$c3/bin/rustup" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$HOME/rustup-calls.txt"
exit 0
EOF
cat > "$c3/bin/node" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
cat > "$c3/bin/gh" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
chmod +x "$c3/bin/apt-get" "$c3/bin/cargo" "$c3/bin/rustfmt" "$c3/bin/rustup" "$c3/bin/node" "$c3/bin/gh"
ln -s "$c3/bin/cargo" "$c3/bin/ld.lld"

out3="$(cd "$c3/work" && env -i HOME="$c3/home" PATH="$c3/bin" bash "$script" 2>&1)"
assert_contains "$out3" "cargo: vorhanden" "case3 cargo"
assert_contains "$out3" "rustfmt: vorhanden" "case3 rustfmt"
assert_contains "$out3" "clippy: vorhanden" "case3 clippy"
assert_contains "$out3" "node: vorhanden" "case3 node"
assert_contains "$out3" "gh: vorhanden" "case3 gh"
assert_contains "$out3" "WebKitWebDriver" "case3 webdriver hint"
assert_contains "$(cat "$c3/home/rustup-calls.txt")" "component add rustfmt clippy" "case3 rustup add"
assert_contains "$(cat "$c3/home/apt-calls.txt")" "install -y lld xvfb libwebkit2gtk-4.1-dev libgtk-3-dev" "case3 apt packages"
env -i HOME="$c3/home" PATH="$c3/bin" bash "$script" >/dev/null 2>&1
env -i HOME="$c3/home" PATH="$c3/bin" bash -ec '
  . "$HOME/.profile"
  . "$HOME/.bashrc"
  test "$CARGO_BUILD_JOBS:$CARGO_INCREMENTAL:$CARGO_PROFILE_DEV_DEBUG:$CARGO_PROFILE_TEST_DEBUG:$RUST_TEST_THREADS" = "1:0:0:0:2"
  test "$RUSTFLAGS" = "-C link-arg=-fuse-ld=lld"
' || fail "case3 build environment"
for rc in "$c3/home/.profile" "$c3/home/.bashrc"; do
  [ "$(grep -Fxc '# Brainfog cloud build settings' "$rc")" = 1 ] || fail "duplicate settings in $rc"
done

# --- Case 4: started with sudo (fake root via id/getent/chown, no real sudo) ---
c4="$tmp/case4"
mkdir -p "$c4/roothome" "$c4/userhome" "$c4/bin" "$c4/work"
cp -a "$c1/bin/." "$c4/bin/"
rm -f "$c4/bin/id"
cat > "$c4/bin/id" <<'EOF'
#!/usr/bin/env bash
echo 0
EOF
cat > "$c4/bin/getent" <<EOF
#!/usr/bin/env bash
[ "\$2" = "alice" ] && echo "alice:x:1000:1000::$c4/userhome:/bin/bash"
EOF
cat > "$c4/bin/chown" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$c4/chown-calls.txt"
EOF
chmod +x "$c4/bin/id" "$c4/bin/getent" "$c4/bin/chown"

out4="$(cd "$c4/work" && env -i HOME="$c4/roothome" SUDO_USER=alice PATH="$c4/bin" bash "$script" 2>&1)"
assert_contains "$out4" "cargo: vorhanden" "case4 cargo"
[ -f "$c4/userhome/rustup-args.txt" ] || fail "case4 rust not installed for SUDO_USER"
[ ! -e "$c4/roothome/.cargo" ] || fail "case4 rust installed for root"
chowns="$(cat "$c4/chown-calls.txt")"
assert_contains "$chowns" "-R alice: $c4/userhome/.cargo" "case4 chown .cargo"
assert_contains "$chowns" "-R alice: $c4/userhome/.profile" "case4 chown .profile"

echo "cloud-setup.sh: Selbsttests grün."
