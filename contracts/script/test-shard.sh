#!/usr/bin/env bash
# SPDX-License-Identifier: BUSL-1.1
# Copyright (c) 2026 Avana Labs
#
# Runs one shard of the Foundry suite: every test file under test/ (fork and differential excluded, as in the default
# profile), split over N shards of about equal run time by script/test-shard.py from the measured times in
# script/test-timings.json. A file of test/invariant/ is one invariant campaign; a campaign too long for one shard is
# split into segments `<file>@<k>/<m>`, each running ceil(runs / m) of its runs at the same depth with a seed of its
# own. Every unit lands in exactly one shard. Extra arguments go to `forge test`. Refresh the times from the shard logs
# of a full run on main: script/update-test-timings.py <log>...
#
# With TEST_RESULTS_DIR set, each forge invocation also writes its results (`forge test --json-file`) to
# $TEST_RESULTS_DIR/<shard or unit>-<n>.json.
#
# Run it at -vv when TEST_RESULTS_DIR is set: from -vvv, forge writes the traces of every test, passing ones too, into
# the results file (gigabytes per shard). After a failed invocation the script runs its failed tests again with
# `--rerun -vvv` (no results file), so the log still shows the traces of every failure.
#
# Usage, from contracts/:  script/test-shard.sh <K> <N> [forge test arguments]
#                          script/test-shard.sh --list <K> <N>     (print the shard's units)
#                          script/test-shard.sh --unit <unit> [forge test arguments]   (one unit, as printed by
#                                                                  script/hotfix-units.py or --list)
set -euo pipefail
list=0
if [ "${1:-}" = --unit ]; then
  units=${2:?usage: test-shard.sh --unit <unit> [forge args]}
  shift 2
  echo "unit: $units"
else
  if [ "${1:-}" = --list ]; then list=1; shift; fi
  K=${1:?usage: test-shard.sh [--list] <K> <N> [forge args]}; N=${2:?usage: test-shard.sh [--list] <K> <N> [forge args]}; shift 2
  [ "$K" -ge 1 ] && [ "$K" -le "$N" ] || { echo "shard $K is outside 1..$N" >&2; exit 2; }
  units=$(python3 script/test-shard.py "$K" "$N")
  [ -n "$units" ] || { echo "shard $K of $N has no units"; exit 0; }
  if [ "$list" = 1 ]; then echo "$units"; exit 0; fi
  echo "shard $K of $N: $(echo "$units" | wc -l | tr -d ' ') units"
fi

# segment_args <k> [forge args]: the arguments with --fuzz-seed moved by k * 2^32 (0xa7a7a, foundry.toml's seed, when
# none is given), so no two segments of a campaign run the same sequences, in this shard or another.
segment_args() {
  local k=$1 seed="" out=() prev=""
  shift
  for a in "$@"; do
    if [ "$prev" = --fuzz-seed ]; then seed=$a; prev=""; continue; fi
    if [ "$a" = --fuzz-seed ]; then prev=$a; continue; fi
    out+=("$a")
  done
  printf '%s\n' --fuzz-seed "$(printf '0x%x' $(( ${seed:-0xa7a7a} + k * 4294967296 )))" ${out[@]+"${out[@]}"}
}

# results_args <name>: `--json-file <file>` when TEST_RESULTS_DIR is set.
results_args() {
  [ -n "${TEST_RESULTS_DIR:-}" ] || return 0
  mkdir -p "$TEST_RESULTS_DIR"
  printf '%s\n' --json-file "$TEST_RESULTS_DIR/$(echo "$1" | tr -c 'A-Za-z0-9._-' '_').json"
}
# show_failures <match-path> [forge args]: runs the failed tests of the last invocation again at -vvv with no results
# file, to print their traces. Never changes the shard's result.
show_failures() {
  local path=$1 a skip=0 keep=()
  shift
  for a in "$@"; do
    if [ "$skip" = 1 ]; then skip=0; continue; fi
    case "$a" in
      --json-file) skip=1 ;;
      -v|-vv|-vvv|-vvvv|-vvvvv) ;;
      *) keep+=("$a") ;;
    esac
  done
  echo "failed tests of $path, again with traces (--rerun -vvv):"
  forge test --match-path "$path" --rerun -vvv ${keep[@]+"${keep[@]}"} || true
}
tag=${K:+shard-$K-of-$N}
tag=${tag:-unit-$units}

# Files that set the deploy scripts' process-wide env vars (AVANA_NETWORK, AVANA_CONFIG, ...) to values of their own.
# Each runs in a forge invocation of its own, so no other file changes those variables while its scripts read them.
OWN_PROCESS='(DeployLoopHook|DeployInPieces|DeployWrittenOperations)\.integration\.t\.sol'  # file names, as an extended regex

# Whole files run in one forge invocation; each file of OWN_PROCESS and each segment runs on its own. Every invocation
# runs even after one fails, and the shard fails if any failed.
rc=0
all_files=$(echo "$units" | grep -v '@' || true)
own=$(echo "$all_files" | grep -E "(^|[/\])($OWN_PROCESS)\$" || true)
files=$(echo "$all_files" | grep -Ev "(^|[/\])($OWN_PROCESS)\$" || true)
if [ -n "$own" ]; then
  while IFS= read -r file; do
    echo "own process: $file"
    res=()
    while IFS= read -r a; do [ -n "$a" ] && res+=("$a"); done < <(results_args "$tag-$file")
    forge test --match-path "$file" ${res[@]+"${res[@]}"} "$@" || { rc=1; show_failures "$file" "$@"; }
  done <<< "$own"
fi
if [ -n "$files" ]; then
  glob="{$(echo "$files" | paste -sd, -)}"
  res=()
  while IFS= read -r a; do [ -n "$a" ] && res+=("$a"); done < <(results_args "$tag-files")
  forge test --match-path "$glob" ${res[@]+"${res[@]}"} "$@" || { rc=1; show_failures "$glob" "$@"; }
fi
segments=$(echo "$units" | grep '@' || true)
if [ -n "$segments" ]; then
  runs=$(python3 script/test-shard.py --runs)
  while IFS= read -r unit; do
    file=${unit%@*}; part=${unit##*@}; k=${part%/*}; m=${part#*/}
    seg_runs=$(( (runs + m - 1) / m ))
    echo "invariant campaign segment: $file, part $k of $m, $seg_runs of $runs runs"
    args=()
    while IFS= read -r a; do args+=("$a"); done < <(segment_args "$k" "$@")
    while IFS= read -r a; do [ -n "$a" ] && args+=("$a"); done < <(results_args "$tag-$file-$k-of-$m")
    FOUNDRY_INVARIANT_RUNS=$seg_runs forge test --match-path "$file" "${args[@]}" \
      || { rc=1; FOUNDRY_INVARIANT_RUNS=$seg_runs show_failures "$file" "${args[@]}"; }
  done <<< "$segments"
fi
exit $rc
