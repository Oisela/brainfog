#!/usr/bin/env bash
# Fast deterministic Didaktik canary and `lern didaktik-pruefstand` gate across both Cargo
# workspaces (`crates/` and `app/src-tauri --features abo-motor`). Fails non-zero if any
# canary group runs 0 tests or silently skips tests via `#[ignore]`.
#
#   scripts/didaktik-canaries.sh              all groups (core + didaktik-pruefstand + app)
#   scripts/didaktik-canaries.sh --kern-nur   workspace crates + lern didaktik-pruefstand
#   scripts/didaktik-canaries.sh --app-nur    app/src-tauri (--features abo-motor)
#   scripts/didaktik-canaries.sh --selbsttest self-test of the 0-test / #[ignore] parser
set -euo pipefail

cd "$(dirname "$0")/.."

MODUS="alle"
if [ $# -gt 1 ]; then
  echo "Aufruf: $0 [--kern-nur | --app-nur | --selbsttest]" >&2
  exit 2
elif [ $# -eq 1 ]; then
  case "$1" in
    --kern-nur)   MODUS="kern" ;;
    --app-nur)    MODUS="app" ;;
    --selbsttest) MODUS="selbsttest" ;;
    *)
      echo "Unbekannte Option: $1 (erlaubt: --kern-nur, --app-nur, --selbsttest)" >&2
      exit 2
      ;;
  esac
fi

GESAMT_PASSED=0
GRUPPEN_OK=0

# Parse cargo test output from stdin and enforce: exit 0, >=1 summary line, passed > 0,
# failed == 0, ignored == 0.
pruefe_ausgabe() {
  local label="$1"
  local rc="$2"
  local zeilen passed failed ignored
  read -r zeilen passed failed ignored < <(
    awk '
      /^test result: / {
        z++
        for (i = 1; i <= NF; i++) {
          if ($i ~ /^passed;?$/)  p += $(i-1) + 0
          if ($i ~ /^failed;?$/)  f += $(i-1) + 0
          if ($i ~ /^ignored;?$/) ig += $(i-1) + 0
        }
      }
      END { printf "%d %d %d %d\n", z+0, p+0, f+0, ig+0 }
    '
  )

  if [ "$rc" -ne 0 ]; then
    echo "FEHLER [$label]: cargo test endete mit Exit $rc ($passed passed, $failed failed, $ignored ignored)." >&2
    return 1
  fi
  if [ "$zeilen" -eq 0 ]; then
    echo "FEHLER [$label]: keine 'test result:'-Zeile in der Ausgabe." >&2
    return 1
  fi
  if [ "$failed" -gt 0 ]; then
    echo "FEHLER [$label]: $failed Test(s) fehlgeschlagen." >&2
    return 1
  fi
  if [ "$ignored" -gt 0 ]; then
    echo "FEHLER [$label]: $ignored Test(s) mit #[ignore] übersprungen (verboten für Canaries)." >&2
    return 1
  fi
  if [ "$passed" -eq 0 ]; then
    echo "FEHLER [$label]: 0 Tests ausgeführt (Filter veraltet oder Test entfernt)." >&2
    return 1
  fi

  GESAMT_PASSED=$((GESAMT_PASSED + passed))
  GRUPPEN_OK=$((GRUPPEN_OK + 1))
  printf '  OK  %-56s %3d passed (0 failed, 0 ignored)\n' "$label" "$passed"
}

laufe_gruppe() {
  local label="$1"
  shift
  local ausgabe rc=0
  ausgabe="$("$@" 2>&1)" || rc=$?
  if ! pruefe_ausgabe "$label" "$rc" <<<"$ausgabe"; then
    echo "--- Ausgabe [$label] ---" >&2
    printf '%s\n' "$ausgabe" >&2
    return 1
  fi
}

laufe_kern() {
  echo "== Didaktik-Canaries (Kern)"
  # lern-core
  laufe_gruppe "lern-core :: tutor_eval" \
    cargo test --locked -p lern-core --tests tutor_eval
  laufe_gruppe "lern-core :: canary_a" \
    cargo test --locked -p lern-core --tests canary_a
  laufe_gruppe "lern-core :: umfang_a_turn_on_the_board" \
    cargo test --locked -p lern-core --tests umfang_a_turn_on_the_board_stays_under_its_bound

  # lern-ki-http
  laufe_gruppe "lern-ki-http :: canary_b" \
    cargo test --locked -p lern-ki-http --tests canary_b
  laufe_gruppe "lern-ki-http :: matrix_canary" \
    cargo test --locked -p lern-ki-http --tests matrix_canary
  laufe_gruppe "lern-ki-http :: benchmark::tests" \
    cargo test --locked -p lern-ki-http --tests benchmark::tests::
  laufe_gruppe "lern-ki-http :: decision_router_benchmark" \
    cargo test --locked -p lern-ki-http --tests benchmark_suite_compares_old_heuristic_vs_new_decision_router
  laufe_gruppe "lern-ki-http :: frei_zug_mit_optionen" \
    cargo test --locked -p lern-ki-http --tests frei_zug_mit_optionen

  # lern-agent
  laufe_gruppe "lern-agent :: stable_cache_prefix" \
    cargo test --locked -p lern-agent --tests splits_dynamic_view_off_the_stable_cache_prefix
  laufe_gruppe "lern-agent :: didaktik_regie_after_cache" \
    cargo test --locked -p lern-agent --tests didaktik_regie_is_appended_after_cached_blocks_and_never_duplicated

  # lern-mcp
  laufe_gruppe "lern-mcp :: canary_b2" \
    cargo test --locked -p lern-mcp --tests canary_b2
  laufe_gruppe "lern-mcp :: canary_bf_t02" \
    cargo test --locked -p lern-mcp --tests canary_bf_t02
  laufe_gruppe "lern-mcp :: every_tool_of_the_bridge" \
    cargo test --locked -p lern-mcp --tests every_tool_of_the_bridge_is_a_tutor_tool_or_has_a_reason

  echo
  echo "== lern didaktik-pruefstand"
  cargo run --locked --quiet -p lern-cli -- didaktik-pruefstand
  local json_out
  json_out="$(cargo run --locked --quiet -p lern-cli -- didaktik-pruefstand --json)"
  python3 -c '
import json, sys
data = json.loads(sys.stdin.read())
szenarien = data.get("szenarien") or []
if not szenarien:
    sys.stderr.write("FEHLER [didaktik-pruefstand]: keine Szenarien im JSON-Bericht.\n")
    sys.exit(1)
for s in szenarien:
    sid = s.get("szenario_id")
    if s.get("befunde"):
        sys.stderr.write(f"FEHLER [didaktik-pruefstand]: Befunde in {sid}.\n")
        sys.exit(1)
    raster = s.get("raster")
    if raster is not None and not raster.get("ok", False):
        sys.stderr.write(f"FEHLER [didaktik-pruefstand]: Raster nicht ok in {sid}.\n")
        sys.exit(1)
print(f"  OK  lern-cli :: didaktik-pruefstand --json              {len(szenarien):3d} Szenarien (0 Befunde)")
' <<<"$json_out"
}

laufe_app() {
  echo "== Didaktik-Canaries (App / abo-motor)"
  laufe_gruppe "lern-app :: canary_d" \
    cargo test --locked --manifest-path app/src-tauri/Cargo.toml --features abo-motor --tests canary_d
  laufe_gruppe "lern-app :: canary_bf_t02" \
    cargo test --locked --manifest-path app/src-tauri/Cargo.toml --features abo-motor --tests canary_bf_t02
  laufe_gruppe "lern-app :: vault_fuer_runde_written_exam" \
    cargo test --locked --manifest-path app/src-tauri/Cargo.toml --features abo-motor --tests vault_fuer_runde_blocks_during_active_written_exam
}

selbsttest() {
  echo "== Selbsttest scripts/didaktik-canaries.sh"

  # 1. Valid single-binary pass
  pruefe_ausgabe "st-ok" 0 >/dev/null <<<$'test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 5 filtered out; finished in 0.01s'

  # 2. Valid multi-binary pass (0 in first, >0 in second)
  pruefe_ausgabe "st-multi-ok" 0 >/dev/null <<<$'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 4 filtered out\ntest result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 1 filtered out'

  # 3. 0 tests executed must fail
  if pruefe_ausgabe "st-null" 0 >/dev/null 2>&1 <<<$'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 12 filtered out'; then
    echo "SELBSTTEST FEHLER: 0 ausgeführte Tests wurden akzeptiert." >&2
    return 1
  fi

  # 4. #[ignore] must fail
  if pruefe_ausgabe "st-ignore" 0 >/dev/null 2>&1 <<<$'test result: ok. 2 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out'; then
    echo "SELBSTTEST FEHLER: ignored > 0 wurde akzeptiert." >&2
    return 1
  fi

  # 5. #[ignore] in a second binary must fail
  if pruefe_ausgabe "st-multi-ignore" 0 >/dev/null 2>&1 <<<$'test result: ok. 2 passed; 0 failed; 0 ignored\ntest result: ok. 0 passed; 0 failed; 1 ignored'; then
    echo "SELBSTTEST FEHLER: ignored > 0 im zweiten Binary wurde akzeptiert." >&2
    return 1
  fi

  # 6. Failed test must fail
  if pruefe_ausgabe "st-fail" 0 >/dev/null 2>&1 <<<$'test result: FAILED. 1 passed; 1 failed; 0 ignored'; then
    echo "SELBSTTEST FEHLER: failed > 0 wurde akzeptiert." >&2
    return 1
  fi

  # 7. Missing test result line must fail
  if pruefe_ausgabe "st-leer" 0 >/dev/null 2>&1 <<<$''; then
    echo "SELBSTTEST FEHLER: leere Ausgabe wurde akzeptiert." >&2
    return 1
  fi

  # 8. Non-zero cargo exit code must fail even with ok summary
  if pruefe_ausgabe "st-rc" 101 >/dev/null 2>&1 <<<$'test result: ok. 1 passed; 0 failed; 0 ignored'; then
    echo "SELBSTTEST FEHLER: Exit-Code != 0 wurde akzeptiert." >&2
    return 1
  fi

  echo "Selbsttest bestanden (8/8 Fälle)."
}

case "$MODUS" in
  selbsttest)
    selbsttest
    ;;
  kern)
    laufe_kern
    echo "Didaktik-Canaries (Kern) bestanden: $GRUPPEN_OK Gruppen, $GESAMT_PASSED Tests."
    ;;
  app)
    laufe_app
    echo "Didaktik-Canaries (App) bestanden: $GRUPPEN_OK Gruppen, $GESAMT_PASSED Tests."
    ;;
  alle)
    laufe_kern
    echo
    laufe_app
    echo
    echo "Didaktik-Canaries (alle) bestanden: $GRUPPEN_OK Gruppen, $GESAMT_PASSED Tests."
    ;;
esac
