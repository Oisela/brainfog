#!/usr/bin/env bash
# Deterministic didactics canary gate (Karte 3333 / BF-T28).
# Runs the core and/or app canary test groups plus `lern didaktik-pruefstand --json`
# and fails closed if any group runs 0 tests, fails, or has ignored tests.
#   scripts/didaktik-canaries.sh              core + app canaries
#   scripts/didaktik-canaries.sh --kern-nur   core crates + lern didaktik-pruefstand
#   scripts/didaktik-canaries.sh --app-nur    app/src-tauri (--features abo-motor)
#   scripts/didaktik-canaries.sh --selbsttest parser self-test (no cargo build)
set -euo pipefail
cd "$(dirname "$0")/.."

# Parses `cargo test` output from stdin and enforces:
#   lines > 0, sum(passed) > 0, sum(failed) == 0, sum(ignored) == 0, no FAILED status.
# Prints "passed failed ignored" on stdout when valid.
pruefe_test_ausgabe() {
  local gruppe="$1"
  local zeilen=0 passed=0 failed=0 ignored=0 failed_status=0
  local re='test result: (ok|FAILED)\. ([0-9]+) passed; ([0-9]+) failed; ([0-9]+) ignored;'
  local zeile
  while IFS= read -r zeile; do
    if [[ "$zeile" =~ $re ]]; then
      zeilen=$((zeilen + 1))
      [[ "${BASH_REMATCH[1]}" = "ok" ]] || failed_status=1
      passed=$((passed + BASH_REMATCH[2]))
      failed=$((failed + BASH_REMATCH[3]))
      ignored=$((ignored + BASH_REMATCH[4]))
    fi
  done

  if [ "$zeilen" -eq 0 ]; then
    echo "FEHLER [$gruppe]: keine 'test result:'-Zeile gefunden" >&2
    return 1
  fi
  if [ "$failed_status" -ne 0 ] || [ "$failed" -gt 0 ]; then
    echo "FEHLER [$gruppe]: $failed fehlgeschlagen ($passed bestanden, $ignored ignoriert)" >&2
    return 1
  fi
  if [ "$ignored" -gt 0 ]; then
    echo "FEHLER [$gruppe]: $ignored ignoriert (Canaries duerfen nie ignoriert sein)" >&2
    return 1
  fi
  if [ "$passed" -eq 0 ]; then
    echo "FEHLER [$gruppe]: 0 Tests gelaufen (Filter-Miss)" >&2
    return 1
  fi
  echo "$passed $failed $ignored"
}

selbsttest() {
  local out

  # 1. Valid multi-target output (one empty target + one target with passed tests).
  out="$(pruefe_test_ausgabe "ok-multi" <<'EOF'
running 0 tests
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 12 filtered out; finished in 0.00s
running 3 tests
test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 5 filtered out; finished in 0.01s
EOF
  )"
  [ "$out" = "3 0 0" ] || { echo "Selbsttest fehlgeschlagen: erwartet '3 0 0', erhalten '$out'" >&2; exit 1; }

  # 2. Zero passed tests across all targets must fail.
  if pruefe_test_ausgabe "null-tests" >/dev/null 2>&1 <<'EOF'
running 0 tests
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 40 filtered out; finished in 0.00s
EOF
  then
    echo "Selbsttest fehlgeschlagen: N==0 haette abbrechen muessen" >&2
    exit 1
  fi

  # 3. Ignored tests > 0 must fail.
  if pruefe_test_ausgabe "ignoriert" >/dev/null 2>&1 <<'EOF'
running 3 tests
test result: ok. 2 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.01s
EOF
  then
    echo "Selbsttest fehlgeschlagen: ignored>0 haette abbrechen muessen" >&2
    exit 1
  fi

  # 4. Failed tests > 0 must fail.
  if pruefe_test_ausgabe "fehlgeschlagen" >/dev/null 2>&1 <<'EOF'
running 3 tests
test result: FAILED. 2 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s
EOF
  then
    echo "Selbsttest fehlgeschlagen: failed>0 haette abbrechen muessen" >&2
    exit 1
  fi

  # 5. Missing test result line must fail.
  if pruefe_test_ausgabe "leer" >/dev/null 2>&1 <<'EOF'
compiling lern-core v0.1.0
EOF
  then
    echo "Selbsttest fehlgeschlagen: fehlende test-result-Zeile haette abbrechen muessen" >&2
    exit 1
  fi

  echo "Selbsttest ok (N>0 bestehen, N==0 / ignored>0 / failed>0 / leer abgelehnt)."
}

if [ "$#" -gt 1 ]; then
  echo "Zu viele Argumente (erlaubt: hoechstens eines von --kern-nur | --app-nur | --selbsttest)" >&2
  exit 2
fi

modus="alle"
case "${1:-}" in
  "") modus="alle" ;;
  --kern-nur) modus="kern" ;;
  --app-nur) modus="app" ;;
  --selbsttest)
    selbsttest
    exit 0
    ;;
  *)
    echo "Unbekanntes Argument: $1 (erlaubt: --kern-nur | --app-nur | --selbsttest)" >&2
    exit 2
    ;;
esac

tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT

uebersicht=()

lauf_gruppe() {
  local gruppe="$1"
  shift
  echo
  echo "== Canary: $gruppe"
  local rc=0
  "$@" 2>&1 | tee "$tmp" || rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "FEHLER [$gruppe]: Befehl brach mit Exit $rc ab" >&2
    exit "$rc"
  fi
  local zahlen p f i
  zahlen="$(pruefe_test_ausgabe "$gruppe" < "$tmp")"
  read -r p f i <<<"$zahlen"
  uebersicht+=("$(printf "%-64s %3d passed, %d failed, %d ignored" "$gruppe" "$p" "$f" "$i")")
}

lauf_kern() {
  lauf_gruppe "lern-core / tutor_eval" \
    cargo test --locked -p lern-core tutor_eval
  lauf_gruppe "lern-core / canary_a" \
    cargo test --locked -p lern-core canary_a
  lauf_gruppe "lern-core / umfang_a_turn_on_the_board_stays_under_its_bound" \
    cargo test --locked -p lern-core umfang_a_turn_on_the_board_stays_under_its_bound

  lauf_gruppe "lern-ki-http / canary_b" \
    cargo test --locked -p lern-ki-http canary_b
  lauf_gruppe "lern-ki-http / matrix_canary" \
    cargo test --locked -p lern-ki-http matrix_canary
  # Skip the opt-in live Gemini API benchmark so deterministic offline benchmarks stay ignored==0.
  lauf_gruppe "lern-ki-http / benchmark" \
    cargo test --locked -p lern-ki-http benchmark -- --skip live_benchmark_mit_gemini_api_key
  lauf_gruppe "lern-ki-http / frei_zug_mit_optionen" \
    cargo test --locked -p lern-ki-http frei_zug_mit_optionen

  lauf_gruppe "lern-agent / splits_dynamic_view_off_the_stable_cache_prefix" \
    cargo test --locked -p lern-agent splits_dynamic_view_off_the_stable_cache_prefix
  lauf_gruppe "lern-agent / didaktik_regie_is_appended_after_cached_blocks" \
    cargo test --locked -p lern-agent didaktik_regie_is_appended_after_cached_blocks_and_never_duplicated

  lauf_gruppe "lern-mcp / canary_b2" \
    cargo test --locked -p lern-mcp canary_b2
  lauf_gruppe "lern-mcp / every_tool_of_the_bridge_is_a_tutor_tool_or_has_a_reason" \
    cargo test --locked -p lern-mcp every_tool_of_the_bridge_is_a_tutor_tool_or_has_a_reason

  echo
  echo "== Canary: lern-cli / didaktik-pruefstand --json"
  local rc=0
  cargo run --locked --quiet -p lern-cli -- didaktik-pruefstand --json >"$tmp" || rc=$?
  if [ "$rc" -ne 0 ]; then
    cat "$tmp" >&2
    echo "FEHLER [lern-cli / didaktik-pruefstand]: Exit $rc" >&2
    exit "$rc"
  fi
  local zeile
  zeile="$(python3 - "$tmp" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as fh:
    data = json.load(fh)
szenarien = data.get("szenarien") or []
if not szenarien:
    sys.stderr.write("FEHLER [lern-cli / didaktik-pruefstand]: 0 Szenarien im Bericht\n")
    sys.exit(1)
score = data.get("schnitt_raster_score")
print(f"lern-cli / didaktik-pruefstand --json                            {len(szenarien)} Szenarien, schnitt_raster_score={score}")
PY
  )"
  uebersicht+=("$zeile")
}

lauf_app() {
  lauf_gruppe "app/src-tauri (abo-motor) / canary_d" \
    cargo test --locked --manifest-path app/src-tauri/Cargo.toml --features abo-motor canary_d
  lauf_gruppe "app/src-tauri (abo-motor) / vault_fuer_runde_blocks_during_active_written_exam" \
    cargo test --locked --manifest-path app/src-tauri/Cargo.toml --features abo-motor vault_fuer_runde_blocks_during_active_written_exam
}

case "$modus" in
  alle)
    lauf_kern
    lauf_app
    ;;
  kern)
    lauf_kern
    ;;
  app)
    lauf_app
    ;;
esac

echo
echo "== Didaktik-Canaries Uebersicht ($modus)"
for zeile in "${uebersicht[@]}"; do
  echo "  $zeile"
done
echo "Alle Didaktik-Canaries gruen."
