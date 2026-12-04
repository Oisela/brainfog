# Sourced (`. scripts/bau/schonen.sh`) by every script that builds or tests on the user's PC (PS1,
# the user 3. 12.): two runners plus test sessions pushed it to load 17 on 8 cores at 87 °C and his
# audio crackled. Nice 19 and idle I/O are inherited by every child (cargo, rustc, npm, the app), so
# his own work always wins; the caps keep one build from taking all 8 cores. Without renice/ionice
# (Windows Git Bash) it only sets the caps. Values set by the caller stay.
renice -n 19 -p $$ >/dev/null 2>&1 || true
ionice -c 3 -p $$ >/dev/null 2>&1 || true
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
export RUST_TEST_THREADS="${RUST_TEST_THREADS:-4}"
