#!/usr/bin/env bash
# SPDX-License-Identifier: BUSL-1.1
# Copyright (c) 2026 Avana Labs
# Slow security tier: on every push to main (.github/workflows/security-slow.yml), by hand (workflow_dispatch) and
# before a release; the layer gate runs its mutate, gambit and necessist steps.
#
#   build    first a strict pass: `forge build -D warnings` per group, so any warning in any file fails the step.
#            The groups are src/, then each folder of test/ (a folder of more than BUILD_CHUNK=60 files is split
#            into alphabetical chunks of that many files) and script/ when it holds Solidity. One compile of all of
#            them would stop at solc's limit of 256 warnings (warning 4591, fatal under -D warnings), since the test
#            contracts print about two contract-size warnings (5574, 3860) per file, which Foundry then ignores; each
#            group stays at about half that limit, and a group that still reaches it fails with its name. Then
#            forge build --force --build-info of src/, test/ and script/ into out-security/build/all, without
#            -D warnings since the strict pass found none; Echidna, Medusa, hevm and Mythril read this build, so
#            out/ and cache/ are never cleaned or overwritten. Strict-pass logs go to out-security/build-strict/
#   echidna  every `*Properties` harness in test/invariant/echidna/, in property mode and in assertion mode, each on
#            a build of its own file and imports (out-security/build/echidna/<Name>, slow-tier settings) with its heap
#            bounded by ECHIDNA_MAX_HEAP; corpora in out-security/corpus/ persist between runs
#   medusa   every `*Properties` harness in test/invariant/echidna/ and test/invariant/medusa/ (property and
#            assertion tests in one campaign), each on a build of its own file and imports
#            (out-security/build/medusa/<Name>, slow-tier settings) with a copy of medusa.json pointing at it
#   halmos   every `check_` function in test/halmos/ (contract names ending in HalmosTest), within HALMOS_TIMEOUT; a
#            counterexample fails, and so does a check that the budget or a solver timeout ends before it completes
#            (script/halmos-outcome.py; ../.github/security/halmos-bounds.json must list no check)
#   hevm     against a local anvil chain (see hevm_targets below): `hevm symbolic` on each assertion entry point of
#            every harness, deployed so its constructor has run (each must reach QED; a counterexample fails the step
#            only when replaying it with `cast call` on the deployed harness ends in Panic(1), and an hevm internal
#            error is reported as not run, see hevm_replay), on the runtime code of every
#            src/ contract and library with its address immutables filled (no assertion violation), and `hevm test`
#            on every `prove_` function in test/symbolic/
#   mythril  script/security-mythril.sh on the runtime code of every src/ contract and library
#   mutate   slither-mutate's mutants (script/mutation-slither.py: the mutators of ci-shards.py SLITHER_MUTATORS) of
#            every implementation file of the layers in ../.github/security/mutation-layers.json, or of one shard of them
#            (MUTATE_SHARD=k/n), each run against its Foundry tests by script/mutation-test.py (`forge test -j 2
#            --fail-fast --match-path <tests>` in the `mutation` profile) in an isolated copy of src/ and test/ under
#            out-security/mutation/root; the mutants come from the lists in MUTATE_LISTS (a folder written by
#            `mutation-slither.py list`, as the CI `mutants` job does), else this step lists them first (one Slither
#            run over the copy); each mutant is killed, survived, timeout or invalid
#            (out-security/mutation/<layer>/<Contract>/shard-<k>.tsv); survivors and timeouts are listed per layer in
#            out-security/mutation/<layer>/survivors.txt (one line each, a multi-line mutant kept whole with its
#            newlines written as \n)
#   gambit   script/security-gambit.sh: Gambit expression mutants of the same files (fixed seed, operators and per-file
#            cap from the `gambit` object of ../.github/security/mutation-layers.json), each run against the same tests with a
#            per-mutant timeout in an isolated copy under out-security/gambit/root; survivors are listed in
#            out-security/gambit/<layer>/survivors.txt, and any survived or timed-out mutant not accepted in
#            ../.github/security/gambit-triage.json fails the step
#   necessist  Necessist (tools/bin/necessist) on the test files of the same layers, in the same kind of isolated copy;
#            every statement whose removal leaves the tests passing is listed in out-security/necessist/<layer>.txt,
#            one line each in the same way
#
# A step with nothing to run prints what it skipped and why and passes; a step whose targets exist fails on any
# failed property, counterexample, unproven harness assertion, untriaged finding or tool error. Every step runs even
# after an earlier one fails; the script exits 1 when any step fails. Reports go to out-security/.
#
# Budgets (environment, with defaults): ECHIDNA_TEST_LIMIT (echidna.yaml), ECHIDNA_TIMEOUT=900 and MEDUSA_TIMEOUT=900
# seconds per harness and mode, ECHIDNA_MAX_HEAP=8g (GHC heap limit), ECHIDNA_HARNESSES (space-separated harness
# names; empty: all), MEDUSA_TEST_LIMIT
# (medusa.json), Medusa's workers (one per CPU, nproc), HEVM_SMT_TIMEOUT=300 seconds per query,
# HEVM_ENTRY_TIMEOUT (seconds of wall clock per hevm run, one entry point or src/ contract; empty: none),
# HEVM_TIMEOUT_REPORTED (space-separated Harness.function entry points whose timeout is reported, not failed),
# HEVM_SMT_MEMORY=1024 MB per z3 instance (hevm's own default), one z3 instance per hevm run (--num-solvers 1), HALMOS_LOOP=8 with one solver thread (--solver-threads 1),
# HALMOS_TIMEOUT (seconds of wall clock per Halmos run; empty: none);
# SECURITY_MEMORY_MAX (empty: no cap) bounds the memory of each hevm and Halmos run (see `capped`);
# BUILD_CHUNK=60 files per strict build group;
# MUTATE_LAYERS and MUTATE_CONTRACTS (space-separated; empty: every layer and contract of
# ../.github/security/mutation-layers.json), MUTATE_SHARD (k/n: the mutants whose index i has i mod n = k - 1; empty: all),
# MUTATE_LISTS (a folder of mutation-slither.py lists; empty: the step lists the mutants first),
# MUTATE_TIMEOUT=600 seconds per mutant (its compile and tests), MUTATE_OPTIMIZED_TIMEOUT=1800 seconds for the
# default-profile run of the optimized-only tests on a survivor, MUTATE_FUZZ_RUNS=256, MUTATE_MUTATORS
# (comma-separated slither-mutate mutators; empty: ci-shards.py SLITHER_MUTATORS), NECESSIST_TIMEOUT=300 seconds per
# removal. The mutate, gambit and necessist steps build in the `mutation` profile of foundry.toml (FOUNDRY_PROFILE).
# GAMBIT_TIMEOUT=300 seconds per Gambit mutant test run, GAMBIT_FUZZ_RUNS (default MUTATE_FUZZ_RUNS).
# Selectors (environment, space-separated; empty: every target, as above), used by CI to run one target per job:
# ECHIDNA_HARNESSES and ECHIDNA_MODES (default "property assertion"), MEDUSA_HARNESSES, HALMOS_CONTRACTS (exact
# contract names, run as --match-contract '^(A|B)$'), HALMOS_TESTS (exact test function names, run as
# --match-test '^(a|b)\('), HEVM_TARGETS (`harness:<Name>`, `src:<Name>`, `test`),
# MYTHRIL_CONTRACTS (src/ contract names), MUTATE_LAYERS and MUTATE_CONTRACTS, NECESSIST_TESTS (test file paths).
# Survivors of `mutate` and `necessist` are a report for the layer gate review, not a failure; a tool error fails.
# Survivors of `gambit` fail until a test kills them or the layer gate review accepts them in the triage file.
#
# Usage, from contracts/:  script/security-slow.sh [step ...]     (no step: all, in the order above)

set -uo pipefail

cd "$(dirname "$0")/.."
ROOT=$PWD
OUT=out-security
BUILD="$OUT/build/all"
export PATH="$ROOT/tools/bin:$ROOT/.venv/bin:$HOME/.foundry/bin:$PATH"
PY="$ROOT/.venv/bin/python"
# Fuzzing corpora persist across runs (and across CI runs on main through the cache), so each campaign starts from
# every sequence that reached new coverage before.
CORPUS="$OUT/corpus"
ECHIDNA_DIR=test/invariant/echidna
MEDUSA_DIR=test/invariant/medusa

ECHIDNA_TIMEOUT=${ECHIDNA_TIMEOUT:-900}
ECHIDNA_MAX_HEAP=${ECHIDNA_MAX_HEAP:-8g}
MEDUSA_TIMEOUT=${MEDUSA_TIMEOUT:-900}
HEVM_SMT_TIMEOUT=${HEVM_SMT_TIMEOUT:-300}
HEVM_ENTRY_TIMEOUT=${HEVM_ENTRY_TIMEOUT:-}
HEVM_TIMEOUT_REPORTED=${HEVM_TIMEOUT_REPORTED:-}
HEVM_SMT_MEMORY=${HEVM_SMT_MEMORY:-1024}
HALMOS_LOOP=${HALMOS_LOOP:-8}
SECURITY_MEMORY_MAX=${SECURITY_MEMORY_MAX:-}

mkdir -p "$OUT"
failed=()

require() {
  for bin in "$@"; do
    if ! command -v "$bin" >/dev/null 2>&1; then
      echo "missing $bin: run script/install-security-tools.sh" >&2
      return 1
    fi
  done
}

# capped <name> <command...>: runs the command, and with SECURITY_MEMORY_MAX set (for example 14G), runs it in a
# transient systemd scope with that MemoryMax and no swap, so the kernel ends the command when it reaches the cap and
# the step reports it, instead of the machine running out of memory and the CI runner shutting down with no log (run
# 43387180884: hevm on PositionProxyProperties and Halmos on check_PROP_019_legSlippage lost their runners). A system
# scope needs root, so the scope is started with sudo and drops back to the calling user before running the command;
# PATH and HOME are passed on explicitly because sudo resets them. On GitHub's ubuntu-24.04 runners sudo needs no
# password. Without SECURITY_MEMORY_MAX (local runs) the command runs as it is.
capped() {
  local name=$1 unit rc result
  shift
  if [ -z "$SECURITY_MEMORY_MAX" ]; then
    "$@"
    return
  fi
  if ! command -v systemd-run >/dev/null 2>&1 || ! sudo -n true 2>/dev/null; then
    echo "$name: SECURITY_MEMORY_MAX=$SECURITY_MEMORY_MAX needs systemd-run and sudo without a password" >&2
    return 1
  fi
  unit="security-slow-$$-$RANDOM"
  sudo -n --preserve-env systemd-run --scope --quiet --unit="$unit" --uid="$(id -u)" --gid="$(id -g)" \
    -p MemoryMax="$SECURITY_MEMORY_MAX" -p MemorySwapMax=0 -- /usr/bin/env "PATH=$PATH" "HOME=$HOME" "$@"
  rc=$?
  result=$(systemctl show "$unit" -p Result --value 2>/dev/null || true)
  if [ "$result" = oom-kill ]; then
    echo "$name: OUT OF MEMORY, ended at MemoryMax=$SECURITY_MEMORY_MAX (systemd scope $unit)" >&2
  elif [ "$rc" -eq 137 ]; then
    echo "$name: killed by SIGKILL (exit 137; scope result: ${result:-unknown}, MemoryMax=$SECURITY_MEMORY_MAX)" >&2
  fi
  sudo -n systemctl reset-failed "$unit" >/dev/null 2>&1 || true
  return "$rc"
}

# slow_env <command...>: runs the command with the settings of the slow-tier build.
# Without dynamic test linking: its foundry-pp/DeployHelper sources are not resolvable by crytic-compile.
# With the CBOR metadata and its IPFS hash, which the release build drops (bytecode_hash = "none"): Echidna tells
# deployed contracts apart by the metadata hash in their runtime code, and without it a harness that deploys
# contracts in its constructor and keeps them in immutables crashes every worker with `Set.elemAt: index out of
# range` before the first call (crytic/echidna#1118). This build is read only by the slow-tier tools; the release
# bytecode check compares out/, which keeps foundry.toml's settings.
slow_env() { FOUNDRY_DYNAMIC_TEST_LINKING=false FOUNDRY_CBOR_METADATA=true FOUNDRY_BYTECODE_HASH=ipfs "$@"; }

BUILD_CHUNK=${BUILD_CHUNK:-60}

# build_groups: one line per strict build group, "<name><TAB><space-separated paths>". Every Solidity file of src/,
# test/ and script/ is in exactly one group; file names hold no spaces.
build_groups() {
  local d files
  printf 'src\tsrc\n'
  for d in test/*/ test script; do
    d=${d%/}
    if [ "$d" = test ]; then
      files=$(find test -maxdepth 1 -name '*.sol' | LC_ALL=C sort)
    else
      files=$(find "$d" -name '*.sol' | LC_ALL=C sort)
    fi
    [ -n "$files" ] || continue
    awk -v dir="$d" -v n="$BUILD_CHUNK" '
      { f[NR] = $0 }
      END {
        k = int((NR + n - 1) / n)
        for (i = 0; i < k; i++) {
          name = (k == 1) ? dir : sprintf("%s %d/%d", dir, i + 1, k)
          line = ""
          for (j = i * n + 1; j <= NR && j <= (i + 1) * n; j++) line = line (line == "" ? "" : " ") f[j]
          printf "%s\t%s\n", name, line
        }
      }' <<<"$files"
  done
}

# build_strict: `forge build -D warnings` of each group into a throwaway output, with the slow-tier settings.
build_strict() {
  local dir="$OUT/build-strict" status=0 name paths log slug
  rm -rf "$dir" && mkdir -p "$dir"
  while IFS=$'\t' read -r name paths; do
    slug=$(tr ' /' '__' <<<"$name")
    log="$dir/$slug.txt"
    echo "=== strict build: $name"
    # shellcheck disable=SC2086
    if ! slow_env forge build --force -D warnings $paths --out "$dir/$slug-out" --cache-path "$dir/$slug-cache" \
      >"$log" 2>&1; then
      status=1
      cat "$log"
      echo "build: $name has a warning or error (see $log)"
    fi
    if grep -qE '\(4591\)|more than 256 warnings' "$log"; then
      status=1
      echo "build: $name reached solc's limit of 256 warnings, so later warnings went unreported; lower BUILD_CHUNK"
    fi
    rm -rf "$dir/$slug-out" "$dir/$slug-cache"
  done < <(build_groups)
  return $status
}

step_build() {
  rm -rf "$BUILD" "$BUILD-cache"
  build_strict 2>&1 | tee "$OUT/build-all.txt"
  [ "${PIPESTATUS[0]}" -eq 0 ] || return 1
  echo "=== build with build info: src/, test/ and script/" | tee -a "$OUT/build-all.txt"
  slow_env forge build --force --build-info --out "$BUILD" --cache-path "$BUILD-cache" 2>&1 | tee -a "$OUT/build-all.txt"
  return "${PIPESTATUS[0]}"
}

ensure_build() { [ -d "$BUILD/build-info" ] || step_build >/dev/null; }

# selected <selector> <name>: true when the selector (space-separated names) is empty or holds <name>.
selected() { [ -z "$1" ] || [[ " $1 " == *" $2 "* ]]; }

# unmatched <step> <selector> <seen>: fails, naming them, when the selector holds a name the step did not find, so a
# CI job given a target that no longer exists fails instead of passing with nothing run.
unmatched() {
  local n missing=()
  for n in $2; do [[ " $3 " == *" $n "* ]] || missing+=("$n"); done
  [ ${#missing[@]} -eq 0 ] && return 0
  echo "$1: no such target: ${missing[*]}" >&2
  return 1
}

# harness_list <dir>...: "<Name><TAB><source>" per harness found in the build.
harness_list() { "$PY" script/security-targets.py harnesses "$BUILD" "$@"; }

# echidna_ran <log>: true when the campaign printed its summary with at least one call, no worker crashed, and no test
# failed or errored.
echidna_ran() {
  local log=$1 calls
  grep -qE 'Crashed|Please report it to https://github.com/crytic/echidna' "$log" && return 1
  calls=$(sed -nE 's/^Total calls: ([0-9]+).*/\1/p' "$log" | tail -n1)
  [ -n "$calls" ] && [ "$calls" -gt 0 ] || return 1
  grep -qE ': (failed|FAILED|falsified|error)' "$log" && return 1
  return 0
}

step_echidna() {
  require echidna || return 1
  ensure_build || return 1
  local list status=0 name source mode log limit=() seen=""
  list=$(harness_list "$ECHIDNA_DIR") || return 1
  if [ -z "$list" ]; then
    echo "echidna: skipped, $ECHIDNA_DIR/ holds no contract named *Properties"
    return 0
  fi
  [ -n "${ECHIDNA_TEST_LIMIT:-}" ] && limit=(--test-limit "$ECHIDNA_TEST_LIMIT")
  mkdir -p "$OUT/echidna"
  local hbuild config
  while IFS=$'\t' read -r name source; do
    selected "${ECHIDNA_HARNESSES:-}" "$name" || continue
    seen+=" $name"
    # Echidna loads every contract of the build it is given, with its source maps and coverage maps. On the build of
    # all of src/, test/ and script/ (about 470 MB of build info) a harness held 2.2 GB of live heap and 4.8 GB in all
    # before its first call, and every CI job died 8 to 13 minutes in with the runner shut down and no log; on a build
    # of the harness's own sources alone the same harness holds 28 MB (604 MB in all). So each harness gets that build,
    # with the slow-tier settings, and a copy of echidna.yaml that points crytic-compile at it.
    hbuild="$OUT/build/echidna/$name"
    config="$OUT/echidna/$name.yaml"
    echo "=== echidna $name: build of $source and its imports"
    if ! slow_env forge build "$source" --build-info --out "$hbuild" --cache-path "$hbuild-cache" \
      >"$OUT/echidna/$name-build.log" 2>&1; then
      cat "$OUT/echidna/$name-build.log"
      echo "echidna: the build of $name failed"
      status=1
      continue
    fi
    sed "s|\"out-security/build/all\"|\"$hbuild\"|" echidna.yaml >"$config"
    if ! grep -qF "\"$hbuild\"" "$config"; then
      echo "echidna: echidna.yaml has no cryticArgs build path to replace" >&2
      return 1
    fi
    for mode in ${ECHIDNA_MODES:-property assertion}; do
      echo "=== echidna $name ($source), $mode mode"
      mkdir -p "$CORPUS/echidna/$name-$mode"
      log="$OUT/echidna/$name-$mode.log"
      # --disable-slither: Echidna's own Slither pass analyses the whole project before fuzzing and fails ("Running
      # slither failed"), so it adds nothing but time; the project's Slither run is in the fast tier.
      # +RTS -M: a heap above ECHIDNA_MAX_HEAP ends Echidna with "Heap exhausted" and a failed step with its log,
      # instead of exhausting the machine. The log is also streamed, so a run that dies still shows how far it got.
      echidna . --config "$config" --contract "$name" --test-mode "$mode" --timeout "$ECHIDNA_TIMEOUT" \
        --disable-slither ${limit[@]+"${limit[@]}"} --corpus-dir "$CORPUS/echidna/$name-$mode" --format text \
        +RTS -M"$ECHIDNA_MAX_HEAP" -RTS 2>&1 | tee "$log" |
        grep --line-buffered -vE '^\[[^]]*\] +(\[Worker [0-9]+\] New coverage|Saved reproducer)'
      if [ "${PIPESTATUS[0]}" -ne 0 ]; then
        status=1
        echo "echidna: $name failed in $mode mode"
      fi
      grep -E ': (passing|failed|FAILED|falsified|error)|Error|ERROR|Crashed|Heap exhausted|^Total calls' "$log" | grep -v '^\[' || true
      # Echidna exits 0 even when its workers crash, and then still prints every test as passing; a run counts only
      # when it executed calls and printed its summary.
      if ! echidna_ran "$log"; then
        status=1
        echo "echidna: $name did not fuzz in $mode mode (crash, no calls or no summary; see $log)"
      fi
    done
  done <<<"$list"
  unmatched echidna "${ECHIDNA_HARNESSES:-}" "$seen" || status=1
  return $status
}

step_medusa() {
  require medusa || return 1
  ensure_build || return 1
  local list status=0 name source limit=() seen="" hbuild config log
  list=$(harness_list "$ECHIDNA_DIR" "$MEDUSA_DIR") || return 1
  if [ -z "$list" ]; then
    echo "medusa: skipped, $ECHIDNA_DIR/ and $MEDUSA_DIR/ hold no contract named *Properties"
    return 0
  fi
  [ -n "${MEDUSA_TEST_LIMIT:-}" ] && limit=(--test-limit "$MEDUSA_TEST_LIMIT")
  # Medusa caches Slither's results for a build; a fresh build needs a fresh cache. The corpus is kept.
  rm -rf "$OUT/medusa" && mkdir -p "$OUT/medusa" "$CORPUS/medusa"
  while IFS=$'\t' read -r name source; do
    selected "${MEDUSA_HARNESSES:-}" "$name" || continue
    seen+=" $name"
    # Medusa, through crytic-compile and its own Slither pass, loads every contract of the build it is given. On the
    # build of all of src/, test/ and script/ (446 MB compressed on c07ddca, up from 254 MB on a6d7acd) every CI job
    # of run 43387180884 died 10 to 16 minutes in with the runner shut down and no log, as Echidna did on that build.
    # So each harness gets a build of its own file and imports, with the slow-tier settings, and a copy of medusa.json
    # that points crytic-compile, Slither and their caches at it, with one worker per CPU.
    hbuild="$OUT/build/medusa/$name"
    config="$OUT/medusa/$name.json"
    log="$OUT/medusa/$name.log"
    echo "=== medusa $name: build of $source and its imports"
    if ! slow_env forge build "$source" --build-info --out "$hbuild" --cache-path "$hbuild-cache" \
      >"$OUT/medusa/$name-build.log" 2>&1; then
      cat "$OUT/medusa/$name-build.log"
      echo "medusa: the build of $name failed"
      status=1
      continue
    fi
    if ! "$PY" - medusa.json "$config" "$hbuild" "$OUT/medusa/$name" <<'PYCONF'
import json, os, sys
src, dst, build, work = sys.argv[1:5]
c = json.load(open(src))
# One worker per CPU (nproc), not medusa.json's fixed 8: on a 4-vCPU runner 8 workers only share the CPUs.
c["fuzzing"]["workers"] = len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else os.cpu_count()
old = "out-security/build/all"
for args in (c["compilation"]["platformConfig"]["args"], c["slither"]["args"]):
    if old not in args:
        sys.exit(f"medusa.json: no {old} build path to replace in {args}")
    args[args.index(old)] = build
c["compilation"]["platformConfig"]["exportDirectory"] = f"{work}/crytic-export"
c["slither"]["cachePath"] = f"{work}/slither_results.json"
json.dump(c, open(dst, "w"), indent="\t")
PYCONF
    then
      echo "medusa: no configuration for $name" >&2
      return 1
    fi
    echo "=== medusa $name ($source)"
    # The log is streamed as well as kept, so a run that dies still shows how far it got.
    medusa fuzz --config "$config" --target-contracts "$name" --timeout "$MEDUSA_TIMEOUT" ${limit[@]+"${limit[@]}"} \
      --corpus-dir "$CORPUS/medusa/$name" --no-color </dev/null 2>&1 | tee "$log"
    if [ "${PIPESTATUS[0]}" -ne 0 ]; then
      status=1
      echo "medusa: $name failed"
    fi
    grep -E '\[(PASSED|FAILED)\]|Test summary|[Ee]rror' "$log" || true
  done <<<"$list"
  unmatched medusa "${MEDUSA_HARNESSES:-}" "$seen" || status=1
  return $status
}

step_halmos() {
  require halmos || return 1
  if ! grep -rqs --include='*.sol' 'function check_' test/halmos; then
    echo "halmos: skipped, test/halmos/ holds no check_ function"
    return 0
  fi
  # HALMOS_CONTRACTS selects exact contract names and HALMOS_TESTS exact test function names (CI runs one of each per
  # job); halmos fails with "No tests with" when the selection matches no test.
  local match='HalmosTest$' tests=() single=() budget=${HALMOS_TIMEOUT:-} loop=$HALMOS_LOOP
  [ -n "${HALMOS_CONTRACTS:-}" ] && match="^($(echo $HALMOS_CONTRACTS | tr ' ' '|'))\$"
  [ -n "${HALMOS_TESTS:-}" ] && tests=(--match-test "^($(echo $HALMOS_TESTS | tr ' ' '|'))\\(")
  # ../.github/security/halmos-bounds.json must hold an empty `bounded` list: every check runs to completion or fails.
  "$PY" script/halmos-outcome.py check || return 1
  # A single-check run (one contract and one test function, as each CI job runs) requires exactly "1 passed".
  if [ "$(wc -w <<<"${HALMOS_CONTRACTS:-}")" -eq 1 ] && [ "$(wc -w <<<"${HALMOS_TESTS:-}")" -eq 1 ]; then
    single=("$(echo $HALMOS_CONTRACTS)" "$(echo $HALMOS_TESTS)")
  fi
  # timeout: at the budget Halmos gets SIGTERM, on which it shuts its solver processes down, and SIGKILL 5 minutes
  # later if it has not exited (a solver call in progress holds the signal back); timeout signals its whole process
  # group, so the solvers end with it. It exits 124 after SIGTERM and 137 after SIGKILL.
  local wrap=()
  if [ -n "$budget" ]; then
    if ! command -v timeout >/dev/null 2>&1; then
      echo "halmos: a budget of ${budget}s needs GNU timeout (coreutils)" >&2
      return 1
    fi
    wrap=(timeout --kill-after=300 "$budget")
  fi
  # Halmos has no deployCode cheatcode, which dynamic test linking turns `new C(...)` into. PYTHONUNBUFFERED: each
  # result line, and each counterexample as the solver finds it, reaches the log at once, so a run ended by its budget
  # still shows which checks passed and every counterexample found. --solver-threads 1: one solver process at a time,
  # so a check's queries do not multiply its memory by the number of CPUs; with SECURITY_MEMORY_MAX the run is capped
  # (`capped`) and a check that reaches the cap is reported.
  # The loop bound is passed in a config file, not on the command line: Halmos ranks the command line above a check's
  # `/// @custom:halmos` annotation and a config file below it, so a check can set its own `--loop`. A check that the
  # bound cuts short fails (script/halmos-outcome.py). --forge-build-out: the output directory of the active Foundry
  # profile (FOUNDRY_PROFILE=halmos in CI, out-halmos/).
  local config="$OUT/halmos.toml" build_out
  printf '[global]\nloop = %s\n' "$loop" >"$config"
  build_out=$(forge config --json | "$PY" -c 'import json, sys; print(json.load(sys.stdin)["out"])') || return 1
  local start=$SECONDS
  capped halmos ${wrap[@]+"${wrap[@]}"} env PYTHONUNBUFFERED=1 FOUNDRY_DYNAMIC_TEST_LINKING=false halmos --root . \
    --forge-build-out "$build_out" --config "$config" --match-contract "$match" ${tests[@]+"${tests[@]}"} \
    --solver-timeout-assertion 0 --solver-threads 1 2>&1 | tee "$OUT/halmos.txt"
  local rc=${PIPESTATUS[0]} exhausted=0
  # The budget ran out when timeout reports it (124), or when it had to kill Halmos (137) once the budget had passed;
  # a 137 before that is the memory cap, which `capped` reports in the log.
  if [ -n "$budget" ]; then
    if [ "$rc" -eq 124 ] || { [ "$rc" -eq 137 ] && [ $((SECONDS - start)) -ge "$budget" ]; }; then exhausted=1; fi
  fi
  # pass or fail (script/halmos-outcome.py): a counterexample fails, and so does a check that its budget or a solver
  # timeout ended before it completed. The outcome goes to out-security/halmos-outcome.json and, in CI, to the job
  # summary.
  "$PY" script/halmos-outcome.py classify "$OUT/halmos.txt" "$rc" "$exhausted" "$OUT/halmos-outcome.json" \
    ${single[@]+"${single[@]}"}
}

# hevm_targets runs every target against a local anvil chain (`--rpc`), never on bare runtime code: on bare code the
# immutables are zero, the storage is empty and every called contract is unknown code, whose revert data hevm leaves
# free, so each call whose failure the contract passes on (a bubbled revert) became an "assertion violation" with
# Panic(1) as that data. The run on main of 2026-11-12 reported such counterexamples on 41 targets, for example 18 on
# Collateralization, one per function that first calls the Lock (`nextRecordId()` included); none was an assertion of
# Avana's code.
#   harness:<Name>  the harness is deployed on the chain, so its constructor runs and deploys and configures the
#                   contracts it tests, as for Echidna and Medusa; each assertion entry point is then run symbolically
#                   from that state, with every contract the call reaches executed from its deployed code and storage.
#                   Each must reach QED.
#   src:<Name>      the contract's runtime code is placed on the chain (`anvil_setCode`) at HEVM_SRC_ADDRESS with its
#                   address immutables filled as a constructor fills them (script/security-targets.py runtime-code)
#                   and its own-address immutables set to that address; every filled address holds the code
#                   `PUSH0 PUSH0 REVERT`, so a call to it reverts with empty data and the caller passes that on or
#                   handles it; an address the caller passes resolves only to accounts on the chain (`--only-deployed`),
#                   so a caller-chosen contract cannot hand back free revert data either. A Panic(1) can then come only
#                   from an `assert` of the contract itself. Paths after a successful call to another contract are
#                   explored by the harness targets, where that contract is deployed.
HEVM_PORT=${HEVM_PORT:-18545}
# --max-iterations per entry point, as "<log name>=<bound>" words (hevm's default bound is 5 revisits of a branch).
# Empty by default: no current harness entry point needs a higher bound.
HEVM_MAX_ITERATIONS_FOR=${HEVM_MAX_ITERATIONS_FOR:-}
HEVM_RPC="http://127.0.0.1:$HEVM_PORT"
HEVM_SRC_ADDRESS=0x000000000000000000000000000000000000a7a5
HEVM_DEPLOYER=0x0000000000000000000000000000000000030000
HEVM_ANVIL_PID=""

hevm_chain_start() {
  anvil --port "$HEVM_PORT" --silent --code-size-limit 1000000 --disable-block-gas-limit --auto-impersonate \
    --chain-id 31337 >"$OUT/hevm/anvil.log" 2>&1 &
  HEVM_ANVIL_PID=$!
  local i
  for i in $(seq 1 100); do
    cast block-number --rpc-url "$HEVM_RPC" >/dev/null 2>&1 && break
    sleep 0.2
  done
  if ! cast rpc --rpc-url "$HEVM_RPC" anvil_setBalance "$HEVM_DEPLOYER" 0xffffffffffffffffffffffff >/dev/null; then
    cat "$OUT/hevm/anvil.log" >&2
    echo "hevm: the local anvil chain did not start" >&2
    return 1
  fi
}

hevm_chain_stop() { [ -n "$HEVM_ANVIL_PID" ] && kill "$HEVM_ANVIL_PID" 2>/dev/null; HEVM_ANVIL_PID=""; }

# hevm_symbolic <log> <args...>: hevm against the chain's latest block; 0 on QED, 1 on a counterexample or error, 2 on
# a partial exploration, 3 when HEVM_ENTRY_TIMEOUT ended the run (no result), 4 when the SECURITY_MEMORY_MAX scope
# killed it (no result). The bound is per run, so a CI job that runs a batch of targets ends each one in time:
# CollateralizationProperties.pledge took 3 h 51 min in run 43677588077
# (24 counterexamples, none reproduced, no iteration bound reached) and an AvanaTimelockProperties entry point ran
# into the 4-hour job limit.
# Block context: hevm 0.58 takes the block number, coinbase, base fee and prevrandao of the fetched block but leaves
# the timestamp symbolic unless --timestamp is given, and sets the chain id to 1 unless --chainid is given. A symbolic
# timestamp includes times before the state it explores was written and times at or above 2^64, which no chain
# reaches; in run 43387180884 SpeedLimitMathProperties.charge(0) can only have failed that way (SpeedLimitMath.roll
# casts the timestamp to uint64), and every counterexample of that run returned normally when replayed with
# `cast call` on the deployed harness. So the timestamp, the number and the chain id are those of the chain block
# the state is read from.
# Solvers: one z3 instance (--num-solvers 1; the default is one per CPU) with HEVM_SMT_MEMORY megabytes (hevm's own
# default is 1,024 MB, and z3 answered `(error "out of memory")` at that limit on the RiskModule, SettlementMath and
# LPPriceMath harnesses in that run). With SECURITY_MEMORY_MAX the whole run is capped (`capped`).
# HEVM_MAX_ITERATIONS_FOR: per-entry-point --max-iterations (default 5), see below.
hevm_symbolic() {
  local log=$1 block ts chain iters=()
  shift
  block=$(cast block-number --rpc-url "$HEVM_RPC") &&
    ts=$(cast block "$block" --field timestamp --rpc-url "$HEVM_RPC") &&
    chain=$(cast chain-id --rpc-url "$HEVM_RPC") || {
    echo "hevm: cannot read the block context from $HEVM_RPC" >"$log"
    return 1
  }
  local key=${log##*/}
  key=${key%.log}
  local entry
  for entry in $HEVM_MAX_ITERATIONS_FOR; do
    [ "${entry%=*}" = "$key" ] && iters=(--max-iterations "${entry#*=}")
  done
  local bound=()
  [ -n "$HEVM_ENTRY_TIMEOUT" ] && bound=(timeout --kill-after=60 "$HEVM_ENTRY_TIMEOUT")
  capped "hevm $key" ${bound[@]+"${bound[@]}"} hevm symbolic --solver z3 --num-solvers 1 \
    --smt-memory "$HEVM_SMT_MEMORY" --smt-timeout "$HEVM_SMT_TIMEOUT" ${iters[@]+"${iters[@]}"} --rpc "$HEVM_RPC" \
    --block "$block" --number "$block" --timestamp "$ts" --chainid "$chain" "$@" >"$log" 2>&1
  local rc=$?
  grep -E 'OUT OF MEMORY|killed by SIGKILL' "$log" || true
  if [ -n "$HEVM_ENTRY_TIMEOUT" ] && [ "$rc" -eq 124 ]; then
    echo "hevm: timed out after $HEVM_ENTRY_TIMEOUT s (HEVM_ENTRY_TIMEOUT)" >>"$log"
    return 3
  fi
  { [ "$rc" -eq 137 ] || grep -q 'killed by SIGKILL' "$log"; } && return 4
  if grep -q 'QED' "$log" && ! grep -qi 'partially explore' "$log"; then return 0; fi
  if grep -qiE 'counterexample|discovered the following|internal error' "$log"; then return 1; fi
  if grep -qi 'partially explore' "$log"; then return 2; fi
  return 1
}

# hevm_replay <log> <address>: replays every counterexample calldata of an hevm log with `cast call` on the deployed
# harness, at the chain's latest block (the state and block context hevm explored). Prints "<reproduced> of <total>"
# and returns 0 when at least one counterexample ends in Panic(1) on the chain, 1 when none does, 2 when the log holds
# no calldata. hevm 0.58 reports counterexamples that the deployed harness does not reproduce (run 43492412351: all
# 124 counterexamples of 7 harnesses returned normally when replayed), so only a reproduced one fails the step.
hevm_replay() {
  local log=$1 addr=$2 cd out total=0 hit=0
  while IFS= read -r cd; do
    [ -n "$cd" ] || continue
    total=$((total + 1))
    out=$(cast call --rpc-url "$HEVM_RPC" --from "$HEVM_DEPLOYER" "$addr" "$cd" 2>&1) && continue
    if echo "$out" | grep -qiE 'assertion failed|0x4e487b710{63}1([^0-9a-f]|$)'; then
      hit=$((hit + 1))
      echo "  reproduced: $cd" >>"$log"
    fi
  done < <(grep -A1 '^Calldata:' "$log" | grep -oE '0x[0-9a-fA-F]+')
  echo "$hit of $total"
  [ "$total" -gt 0 ] || return 2
  [ "$hit" -gt 0 ] && return 0
  return 1
}

# hevm_deploy <creation-code file>: deploys it from HEVM_DEPLOYER and prints the new address; fails when the
# constructor reverts.
hevm_deploy() {
  local receipt
  receipt=$(cast send --rpc-url "$HEVM_RPC" --unlocked --from "$HEVM_DEPLOYER" --gas-limit 29000000000 \
    --create "0x$(cat "$1")" --json) || return 1
  "$PY" -c 'import json,sys; r=json.loads(sys.argv[1]); assert int(r["status"], 16) == 1; print(r["contractAddress"])' \
    "$receipt"
}

step_hevm() {
  require hevm z3 anvil cast || return 1
  ensure_build || return 1
  mkdir -p "$OUT/hevm"
  hevm_chain_start || { hevm_chain_stop; return 1; }
  hevm_targets
  local rc=$?
  hevm_chain_stop
  return $rc
}

hevm_targets() {
  local status=0 list name source sig hex rc addr seen=""

  list=$(harness_list "$ECHIDNA_DIR" "$MEDUSA_DIR") || return 1
  if [ -z "$list" ]; then
    echo "hevm harnesses: skipped, no *Properties harness in $ECHIDNA_DIR/ or $MEDUSA_DIR/"
  fi
  while IFS=$'\t' read -r name source; do
    [ -n "$name" ] || continue
    selected "${HEVM_TARGETS:-}" "harness:$name" || continue
    seen+=" harness:$name"
    hex="$OUT/hevm/$name.init.hex"
    "$PY" script/security-targets.py creation-code "$BUILD" "$name" "$hex" || return 1
    if ! addr=$(hevm_deploy "$hex"); then
      echo "hevm $name: FAIL, the harness constructor reverted on the local chain"
      status=1
      continue
    fi
    echo "hevm $name: deployed at $addr"
    while IFS= read -r sig; do
      [ -n "$sig" ] || continue
      local slog="$OUT/hevm/$name.${sig%%(*}.log" replayed
      hevm_symbolic "$slog" --address "$addr" --sig "$sig"
      rc=$?
      case $rc in
        0) echo "hevm $name.$sig: QED" ;;
        2) echo "hevm $name.$sig: FAIL, explored only partially (see $slog)"; status=1 ;;
        3)
          if [[ " $HEVM_TIMEOUT_REPORTED " == *" $name.${sig%%(*} "* ]]; then
            echo "hevm $name.$sig: timed out after $HEVM_ENTRY_TIMEOUT s, no result; reported, not failed (HEVM_TIMEOUT_REPORTED) (see $slog)"
          else
            echo "hevm $name.$sig: FAIL, timed out after $HEVM_ENTRY_TIMEOUT s, no result (see $slog)"; status=1
          fi
          ;;
        *)
          if grep -qi 'internal error' "$slog"; then
            # A crash of hevm itself proves nothing either way: reported, not counted as a finding.
            echo "hevm $name.$sig: NOT RUN, hevm internal error (see $slog)"
          elif replayed=$(hevm_replay "$slog" "$addr"); then
            echo "hevm $name.$sig: FAIL, $replayed counterexamples reproduce on the deployed harness (see $slog)"
            status=1
          elif [ $? -eq 1 ]; then
            echo "hevm $name.$sig: unconfirmed, $replayed counterexamples reproduce on the deployed harness (see $slog)"
          else
            echo "hevm $name.$sig: FAIL (see $slog)"
            status=1
          fi
          ;;
      esac
    done < <("$PY" script/security-targets.py assertion-sigs "$BUILD" "$name")
  done <<<"$list"

  list=$("$PY" script/security-targets.py runtime-code "$BUILD" "$OUT/hevm/code" "$HEVM_SRC_ADDRESS") || return 1
  # Each filled immutable address (FILL_BASE + k in security-targets.py) and address 0 (an address read from the empty
  # storage) get the code `PUSH0 PUSH0 REVERT`: every call to them reverts with empty data, as a call to an account
  # without code ends in an empty revert of the caller. hevm cannot use an account without code fetched from the chain
  # (an internal error, or free return data at address 0), and empty revert data can never read as Panic(1).
  local k
  for k in $(seq 0 128); do
    cast rpc --rpc-url "$HEVM_RPC" anvil_setCode "$( [ "$k" = 0 ] && printf '0x%040x' 0 || printf '0xa7a4%036x' "$k")" \
      0x5f5ffd >/dev/null || return 1
  done
  # Each external library a contract calls is linked to an address of its own (security-targets.py `link_address`,
  # listed in links.tsv); the library's own runtime code goes there, so a library call runs the library as deployed.
  local laddr lname
  while IFS=$'\t' read -r laddr lname; do
    [ -n "$laddr" ] || continue
    cast rpc --rpc-url "$HEVM_RPC" anvil_setCode "$laddr" "0x$(cat "$OUT/hevm/code/$lname.hex")" >/dev/null || return 1
  done <"$OUT/hevm/code/links.tsv"
  if [ -z "$list" ]; then
    echo "hevm src: skipped, no contract or library under src/ compiles to runtime code"
  fi
  while IFS=$'\t' read -r name hex; do
    [ -n "$name" ] || continue
    selected "${HEVM_TARGETS:-}" "src:$name" || continue
    seen+=" src:$name"
    cast rpc --rpc-url "$HEVM_RPC" anvil_setCode "$HEVM_SRC_ADDRESS" "0x$(cat "$hex")" >/dev/null &&
      cast rpc --rpc-url "$HEVM_RPC" anvil_mine >/dev/null || return 1
    local sigs="" sig slog
    # These two implementations exhaust a runner when hevm explores the full selector dispatcher at once. Keep the
    # check complete by exploring each ABI entry separately; any result short of QED fails CI for these targets.
    # LoopExecutor's whole dispatcher passed the 14 GB cap (run 48215164161, batch 5).
    if [ "$name" = AaveAdapter ] || [ "$name" = FlashloanRepay ] || [ "$name" = LoopExecutor ]; then
      sigs=$("$PY" script/security-targets.py external-sigs "$BUILD" "$name") || return 1
    fi
    if [ -n "$sigs" ]; then
      # Entry points that take a dynamic array are excluded: hevm 0.58 stops on them with `Internal Error: TODO:
      # symbolic abi encoding for bytes[]` (and `address[]`), a limit of hevm, not a result (run 45028809909, batches
      # 1 and 4). Each is run instead through the fixed-length wrappers of `<Name>FixedEntries`
      # (test/symbolic/FixedArrayEntries.sol), deployed at the next free address and delegatecalling this code, so
      # the caller and the empty storage are those of the bare target: two calls per multicall, two position keys per
      # collectFees, and one asset and one swap per flash loan, as the adapter and FlashloanRepay use them.
      # Entry points that take a struct are excluded the same way: hevm 0.58 cannot parse a tuple in --sig
      # (`Internal Error: ... ParserError: Expected type name`, run 48215164161, batch 1). AaveAdapter's loop,
      # deleverage and close and LoopExecutor's loop and unwind run through the same wrappers, one leg each.
      local leg='(uint128,uint128,uint160,(address,uint24,int24,address,bytes)[])[]'
      local unwind="(uint256,uint128,uint128,uint128,uint128,uint160,uint256,uint256,uint48,$leg) memory"
      local steps="(uint128,uint128,uint128,uint160,uint128,$leg)[] memory,(uint256,uint256,uint128,uint48) memory"
      sigs=$(grep -vxF -e 'multicall(bytes[] memory)' -e 'collectFees(uint256,bytes32[] memory)' \
        -e 'executeOperation(address[] memory,uint256[] memory,uint256[] memory,address,bytes memory)' \
        -e "loop(bytes32,address,uint256,uint256,$steps)" \
        -e "deleverage(bytes32,address,uint256,uint256,$unwind)" -e "close(bytes32,address,uint256,uint256,$unwind)" \
        -e "loop(address,bytes32,uint256,uint256,$steps)" -e "unwind(address,bytes32,uint256,uint256,$unwind,bool)" \
        <<<"$sigs")
      local whex="$OUT/hevm/${name}FixedEntries.init.hex" waddr wsigs
      "$PY" script/security-targets.py creation-code "$BUILD" "${name}FixedEntries" "$whex" || return 1
      printf '%064x' "$HEVM_SRC_ADDRESS" >>"$whex"
      if ! waddr=$(hevm_deploy "$whex"); then
        echo "hevm src ${name}FixedEntries: FAIL, the wrapper constructor reverted on the local chain"
        status=1
      else
        wsigs=$("$PY" script/security-targets.py external-sigs "$BUILD" "${name}FixedEntries" | grep -vxF 'IMPL()')
        # Each wrapper line carries its address after a tab; the bare entry points run at HEVM_SRC_ADDRESS.
        sigs+=$'\n'$(sed "s/\$/\t$waddr/" <<<"$wsigs")
      fi
      local at
      while IFS=$'\t' read -r sig at; do
        [ -n "$sig" ] || continue
        slog="$OUT/hevm/src-$name.${sig//[^a-zA-Z0-9_]/_}.log"
        hevm_symbolic "$slog" --address "${at:-$HEVM_SRC_ADDRESS}" --only-deployed --sig "$sig"
        rc=$?
        case $rc in
          0) echo "hevm src $name.$sig: QED" ;;
          2) echo "hevm src $name.$sig: FAIL, explored only partially (see $slog)"; status=1 ;;
          3) echo "hevm src $name.$sig: FAIL, timed out after $HEVM_ENTRY_TIMEOUT s (see $slog)"; status=1 ;;
          4) echo "hevm src $name.$sig: FAIL, killed at the memory cap, no result (see $slog)"; status=1 ;;
          *) echo "hevm src $name.$sig: FAIL (see $slog)"; status=1 ;;
        esac
      done <<<"$sigs"
    else
      slog="$OUT/hevm/src-$name.log"
      hevm_symbolic "$slog" --address "$HEVM_SRC_ADDRESS" --only-deployed
      rc=$?
      case $rc in
        0) echo "hevm src $name: QED" ;;
        2) echo "hevm src $name: no assertion violation found, explored partially (see $slog)" ;;
        3) echo "hevm src $name: no assertion violation found, timed out after $HEVM_ENTRY_TIMEOUT s (see $slog)" ;;
        4) echo "hevm src $name: FAIL, killed at the memory cap, no result (see $slog)"; status=1 ;;
        *) echo "hevm src $name: FAIL (see $slog)"; status=1 ;;
      esac
    fi
  done <<<"$list"

  if ! selected "${HEVM_TARGETS:-}" test; then
    :
  elif ! grep -rqs --include='*.sol' 'function prove_' test/symbolic; then
    echo "hevm test: skipped, test/symbolic/ holds no prove_ function"
  else
    seen+=" test"
    # hevm test reads <root>/out; an isolated root keeps that build out of the workspace's out/.
    local root="$OUT/hevm/root" f
    rm -rf "$root" && mkdir -p "$root"
    for f in src test script dependencies foundry.toml remappings.txt; do ln -s "$ROOT/$f" "$root/$f"; done
    if (cd "$root" && forge build --ast --skip script >"$ROOT/$OUT/hevm/test-build.log" 2>&1) &&
      capped "hevm test" hevm test --root "$root" --solver z3 --num-solvers 1 --smt-memory "$HEVM_SMT_MEMORY" \
        --smt-timeout "$HEVM_SMT_TIMEOUT" 2>&1 | tee "$OUT/hevm/test.log"; then
      echo "hevm test: pass"
    else
      echo "hevm test: FAIL (see $OUT/hevm/test.log)"
      status=1
    fi
  fi
  unmatched hevm "${HEVM_TARGETS:-}" "$seen" || status=1
  return $status
}

step_mythril() {
  ensure_build || return 1
  MYTHRIL_CONTRACTS="${MYTHRIL_CONTRACTS:-}" script/security-mythril.sh "$BUILD"
}

MUTATE_TIMEOUT=${MUTATE_TIMEOUT:-600}
MUTATE_OPTIMIZED_TIMEOUT=${MUTATE_OPTIMIZED_TIMEOUT:-1800}
MUTATE_FUZZ_RUNS=${MUTATE_FUZZ_RUNS:-256}
NECESSIST_TIMEOUT=${NECESSIST_TIMEOUT:-300}
# The prebuilt dependency outputs the test fixtures deploy from (vm.getCode / deployCode of out-<name>/...).
DEP_OUTS="out-aave out-univ3 out-univ3-periphery out-slipstream-v1 out-slipstream-main out-aerodrome out-univ4 out-permit2"

# solc_bin: the solc of foundry.toml's solc_version, from Foundry's svm cache (macOS or Linux) or tools/bin.
solc_bin() {
  local v d
  v=$(sed -nE 's/^solc_version *= *"([0-9.]+)".*/\1/p' foundry.toml | head -n1)
  for d in "$HOME/Library/Application Support/svm" "${XDG_DATA_HOME:-$HOME/.local/share}/svm" "$HOME/.svm"; do
    [ -x "$d/$v/solc-$v" ] && { echo "$d/$v/solc-$v"; return 0; }
  done
  [ -x "$ROOT/tools/bin/solc-$v" ] && { echo "$ROOT/tools/bin/solc-$v"; return 0; }
  echo "missing solc $v: run forge build once so Foundry installs it" >&2
  return 1
}

# isolated_root <dir>: a project copy whose src/ and test/ the mutation tools may edit in place, so an interrupted run
# never leaves a mutant in the workspace; its own out/ and cache/ keep the workspace build untouched. bin/solc is the
# project's solc, first on PATH, because slither-mutate compiles each mutant with the `solc` it finds.
isolated_root() {
  local root=$1 f solc
  solc=$(solc_bin) || return 1
  rm -rf "$root" && mkdir -p "$root/bin"
  cp -R src test "$root/"
  for f in script foundry.toml remappings.txt $DEP_OUTS; do
    [ -e "$f" ] && ln -s "$ROOT/$f" "$root/$f"
  done
  # dependencies/ is hard-linked, not symlinked: forge follows a symlink out of the copy to the workspace's
  # dependencies/, where the context remappings of remappings.txt (dependencies/aave-v4-<commit>/:src/=...) no longer
  # match, so Aave V4's own `src/...` imports are not found. The tools never edit dependencies/.
  if [ -e dependencies ]; then
    cp -al "$ROOT/dependencies" "$root/dependencies" 2>/dev/null ||
      { rm -rf "$root/dependencies" && cp -R "$ROOT/dependencies" "$root/dependencies"; } || return 1
  fi
  ln -s "$solc" "$root/bin/solc"
}

step_mutate() {
  require forge || return 1
  local list lists status=0 layer name file tests root="$OUT/mutation/root" dir shard=1 shards=1 mutators=()
  if [ -n "${MUTATE_SHARD:-}" ]; then
    shard=${MUTATE_SHARD%/*} shards=${MUTATE_SHARD#*/}
  fi
  list=$("$PY" script/mutation-targets.py contracts --layers "${MUTATE_LAYERS:-}" --contracts "${MUTATE_CONTRACTS:-}") || return 1
  if [ -z "$list" ]; then
    echo "mutate: skipped, no implementation file in the selected layers of ../.github/security/mutation-layers.json"
    return 0
  fi
  isolated_root "$root" || return 1
  [ -n "${MUTATE_MUTATORS:-}" ] && mutators=(--mutators "$MUTATE_MUTATORS")
  lists=${MUTATE_LISTS:-}
  if [ -z "$lists" ]; then
    lists="$ROOT/$OUT/mutation/lists"
    echo "=== listing the slither-mutate mutants (see $OUT/mutation/list.log)"
    if ! (cd "$root" && PATH="$PWD/bin:$PATH" FOUNDRY_PROFILE=mutation "$PY" "$ROOT/script/mutation-slither.py" list \
      "$lists" --layers "${MUTATE_LAYERS:-}" --contracts "${MUTATE_CONTRACTS:-}" ${mutators[@]+"${mutators[@]}"} \
      >"$ROOT/$OUT/mutation/list.log" 2>&1); then
      echo "mutate: listing the mutants failed (see $OUT/mutation/list.log)"
      return 1
    fi
  fi
  case $lists in /*) ;; *) lists="$ROOT/$lists" ;; esac
  while IFS=$'\t' read -r layer name file tests; do
    dir="$ROOT/$OUT/mutation/$layer/$name"
    mkdir -p "$dir"
    echo "=== slither-mutate mutants of $name ($file), shard $shard of $shards, layer $layer, tests $tests"
    if [ ! -f "$lists/$layer/$name.json" ]; then
      status=1
      echo "mutate: no mutant list for $name in $lists"
      continue
    fi
    if ! (cd "$root" && PATH="$PWD/bin:$PATH" FOUNDRY_PROFILE=mutation FOUNDRY_FUZZ_RUNS="$MUTATE_FUZZ_RUNS" \
      "$PY" "$ROOT/script/mutation-slither.py" run "$lists/$layer/$name.json" "$dir" --shard "$shard" \
      --shards "$shards" --timeout "$MUTATE_TIMEOUT" --optimized-timeout "$MUTATE_OPTIMIZED_TIMEOUT"); then
      status=1
      echo "mutate: $name did not run to the end (see $dir/shard-$shard.log)"
    fi
    # One line per surviving or timed-out mutant, its texts escaped as in script/mutation-records.py.
    [ -f "$dir/shard-$shard.tsv" ] && awk -F'\t' -v n="$name" 'NR > 1 && ($5 == "survived" || $5 == "timeout") {
      printf "%s: [%s] Line %s: '\''%s'\'' ==> '\''%s'\'' --> %s\n", n, $2, $4, $7, $8, ($5 == "survived" ? "UNCAUGHT" : "TIMEOUT")
    }' "$dir/shard-$shard.tsv" >>"$ROOT/$OUT/mutation/$layer/survivors.txt"
    # The isolated copy must be unchanged after the run: every mutant is written back to the original.
    if ! diff -q "$file" "$root/$file" >/dev/null; then
      status=1
      echo "mutate: $file was not restored in the isolated copy; recreating it"
      isolated_root "$root" || return 1
    fi
  done <<<"$list"
  for dir in "$OUT"/mutation/*; do
    [ -f "$dir/survivors.txt" ] && echo "survivors and timeouts: $(wc -l <"$dir/survivors.txt" | tr -d ' ') in $dir/survivors.txt"
  done
  return $status
}

step_gambit() {
  MUTATE_FUZZ_RUNS="$MUTATE_FUZZ_RUNS" script/security-gambit.sh
}

step_necessist() {
  require forge || return 1
  if ! command -v necessist >/dev/null 2>&1; then
    echo "missing necessist: run script/install-security-tools.sh --necessist (needs cargo)" >&2
    return 1
  fi
  local list status=0 layer files root="$OUT/necessist/root"
  list=$("$PY" script/mutation-targets.py tests --layers "${MUTATE_LAYERS:-}" --contracts "${MUTATE_CONTRACTS:-}") || return 1
  if [ -n "${NECESSIST_TESTS:-}" ]; then
    unmatched necessist "$NECESSIST_TESTS" "$(cut -f2 <<<"$list" | tr '\n' ' ')" || return 1
    list=$(awk -F'\t' -v sel=" $NECESSIST_TESTS " 'index(sel, " " $2 " ")' <<<"$list")
  fi
  if [ -z "$list" ]; then
    echo "necessist: skipped, no test file in the selected layers of ../.github/security/mutation-layers.json"
    return 0
  fi
  mkdir -p "$OUT/necessist"
  # Test files that declare a test the `mutation` profile leaves out (its no_match_test: tests of the release build's
  # gas) run in the default profile, so their statements are removed under the build those tests check.
  local optimized group profile f
  optimized=$(sed -nE 's/^no_match_test *= *"(.*)"$/\1/p' foundry.toml)
  for layer in $(cut -f1 <<<"$list" | sort -u); do
    files=$(awk -F'\t' -v l="$layer" '$1 == l {print $2}' <<<"$list")
    isolated_root "$root" || return 1
    echo "=== necessist, layer $layer: $(wc -l <<<"$files" | tr -d ' ') test file(s)"
    : >"$OUT/necessist/$layer.log"
    for profile in mutation default; do
      group=""
      for f in $files; do
        if [ -n "$optimized" ] && grep -qE "function ($optimized)\(" "$f"; then
          [ $profile = default ] && group+=" $f"
        else
          [ $profile = mutation ] && group+=" $f"
        fi
      done
      [ -n "$group" ] || continue
      # shellcheck disable=SC2086
      if ! (cd "$root" && PATH="$PWD/bin:$PATH" FOUNDRY_PROFILE=$profile FOUNDRY_FUZZ_RUNS="$MUTATE_FUZZ_RUNS" \
        necessist --framework foundry --timeout "$NECESSIST_TIMEOUT" --no-sqlite $group -- -j 2 \
        >>"$ROOT/$OUT/necessist/$layer.log" 2>&1); then
        status=1
        echo "necessist: layer $layer failed in the $profile profile (see $OUT/necessist/$layer.log)"
      fi
    done
    # One line per passing removal, a multi-line statement kept whole (script/mutation-records.py).
    if ! "$PY" script/mutation-records.py necessist "$OUT/necessist/$layer.log" >"$OUT/necessist/$layer.txt"; then
      status=1
      echo "necessist: could not read the removals of layer $layer from $OUT/necessist/$layer.log"
    fi
    echo "necessist: $(wc -l <"$OUT/necessist/$layer.txt" | tr -d ' ') removal(s) left the tests passing (see $OUT/necessist/$layer.txt)"
  done
  return $status
}

notes() {
  cat <<'EOF'
Not run, by design:
  manticore  archived upstream (trailofbits/manticore, last release 0.3.7 in February 2022); hevm, Halmos and
             Mythril run the symbolic execution it provided
  mythx      the hosted service shut down effective 31 March (mythx.io/sunset) and its API no longer answers;
             Mythril, its open-source engine, runs locally above
  kontrol    needs the K framework (kup and Nix); hevm and Halmos cover symbolic proofs of Foundry tests
EOF
}

ALL=(build echidna medusa halmos hevm mythril mutate gambit necessist)
steps=("$@")
[ ${#steps[@]} -eq 0 ] && steps=("${ALL[@]}")

for s in "${steps[@]}"; do
  if ! declare -F "step_$s" >/dev/null; then
    echo "security-slow: unknown step $s (steps: ${ALL[*]})" >&2
    exit 2
  fi
  echo
  echo "##### $s"
  start=$SECONDS
  if "step_$s"; then
    echo "##### $s: pass ($((SECONDS - start))s)"
  else
    echo "##### $s: FAIL ($((SECONDS - start))s)"
    failed+=("$s")
  fi
done

echo
notes
echo
if [ ${#failed[@]} -gt 0 ]; then
  echo "security-slow: FAIL in ${failed[*]} (reports in $OUT/)"
  exit 1
fi
echo "security-slow: every step passed (reports in $OUT/)"
