#!/usr/bin/env bash
# Regenerates the TypeScript types in typen/ from the Rust types (ts-rs, feature `ts`).
# Stale files are removed first so that deleted or renamed types do not linger.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -f typen/*.ts
# ts-rs writes one file per `#[ts(export)]` type from its derived `export_bindings_*` tests.
# No test filter: the hand-written ts tests must run here too, CI only runs them through this script.
# The target directory comes from TS_RS_EXPORT_DIR in .cargo/config.toml.
cargo test -p lern-core --features ts
