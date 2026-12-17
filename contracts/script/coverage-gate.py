#!/usr/bin/env python3
# SPDX-License-Identifier: BUSL-1.1
# Copyright (c) 2026 Avana Labs
"""Per-file branch-coverage gate of src/, read from a `forge coverage --report lcov` file.

    coverage-gate.py <lcov.info> --config ../.github/security/coverage-thresholds.json [--update] [--summary <file>]

Config (JSON):

    {
      "floor": 80,
      "files": {"src/lock/lock/Lock.sol": 100, ...},
      "unreachable": {"src/...": [{"function": ..., "branch": ..., "reason": ..., "tests": ...}, ...]},
      "unrecorded": {"src/...": [{"line": ..., "branches": ..., "reason": ..., "tests": [...]}, ...]}
    }

`floor` is the branch coverage every file must reach (80 %, decided 2026-11-12). Every file under src/ that has at
least one branch in the lcov report needs an entry in `files`, its minimum branch coverage in whole percent; a minimum
may be higher than the floor, never lower (a minimum below the floor is a config error). A file fails when its
measured branch coverage is below its minimum; a file with branches but no entry fails too. An entry naming a file
without branches in the report fails, so no entry outlives its file.

Measured branch coverage is branches hit / (branches found - unreachable), in percent. Only a branch listed under
`unreachable` with the function, the branch, the reason it cannot be reached and the tests that show the reachable
side leaves the denominator, one branch per entry; an entry without all four fields is a config error.

`unrecorded` is for a branch that tests run but forge does not record (a single-condition `require(x, Error())` in a
file the coverage profile builds with via-IR). One entry per source line: the line, how many of its branches stay
unrecorded, the reason, and the test functions that run them. Those branches leave the denominator too. An entry fails
when one of its test functions is not found under test/, or when the report shows fewer unrecorded branches on that
line than the entry says (forge records it now: lower or remove the entry). `unreachable` stays for branches no call
can reach.

--update rewrites `files`: a file without an entry gets the larger of the floor and the measured value rounded down;
an existing minimum is raised to the measured value rounded down when that is higher and is never lowered; entries of
files without branches are removed. Run it after adding tests, review the diff, and commit it.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read_lcov(path: Path) -> tuple[dict[str, tuple[int, int]], dict[str, dict[int, int]]]:
    """({source file: (branches found, branches hit)}, {source file: {line: branches not hit}}) for files under src/."""
    out: dict[str, tuple[int, int]] = {}
    unhit: dict[str, dict[int, int]] = {}
    current = None
    found = hit = 0
    for raw in path.read_text(encoding="utf8").splitlines():
        if raw.startswith("SF:"):
            current = raw[3:].strip()
            if current.startswith(str(ROOT) + "/"):
                current = current[len(str(ROOT)) + 1 :]
            found = hit = 0
        elif raw.startswith("BRDA:") and current is not None and current.startswith("src/"):
            line, _, _, taken = raw[5:].split(",")
            if taken in ("-", "0"):
                per_line = unhit.setdefault(current, {})
                per_line[int(line)] = per_line.get(int(line), 0) + 1
        elif raw.startswith("BRF:"):
            found = int(raw[4:])
        elif raw.startswith("BRH:"):
            hit = int(raw[4:])
        elif raw == "end_of_record" and current is not None:
            if current.startswith("src/"):
                f, h = out.get(current, (0, 0))
                out[current] = (f + found, h + hit)
            current = None
    return out, unhit


def test_functions(root: Path) -> set[str]:
    """Names of the test functions declared under test/."""
    names: set[str] = set()
    for path in (root / "test").rglob("*.sol"):
        names.update(re.findall(r"function\s+(test\w*|invariant\w*)\s*\(", path.read_text(encoding="utf8")))
    return names


def percent(found: int, hit: int) -> float:
    return 100.0 * hit / found


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("lcov", type=Path)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--update", action="store_true")
    parser.add_argument("--summary", type=Path)
    args = parser.parse_args()

    report, unhit = read_lcov(args.lcov)
    measured = {f: v for f, v in report.items() if v[0] > 0}
    if not measured:
        print("coverage-gate: the lcov report holds no branch of a src/ file", file=sys.stderr)
        return 1
    config = json.loads(args.config.read_text(encoding="utf8")) if args.config.exists() else {}
    floor = int(config.get("floor", 80))
    minimums: dict[str, int] = dict(config.get("files", {}))
    unreachable: dict[str, list] = dict(config.get("unreachable", {}))
    errors = [f"{f}: minimum {m} is below the floor of {floor} %" for f, m in sorted(minimums.items())
              if isinstance(m, int) and m < floor]
    for f, entries in sorted(unreachable.items()):
        for i, e in enumerate(entries):
            missing = [k for k in ("function", "branch", "reason", "tests") if not str(e.get(k, "")).strip()]
            if missing:
                errors.append(f"{f}: unreachable entry {i + 1} has no {', '.join(missing)}")
    unrecorded: dict[str, list] = dict(config.get("unrecorded", {}))
    known_tests = test_functions(ROOT) if unrecorded else set()
    skipped: dict[str, int] = {}
    for f, entries in sorted(unrecorded.items()):
        seen: set[int] = set()
        for i, e in enumerate(entries):
            line, count, tests = e.get("line"), e.get("branches"), e.get("tests")
            where = f"{f}: unrecorded entry {i + 1}"
            if not isinstance(line, int) or not isinstance(count, int) or count < 1:
                errors.append(f"{where} needs a whole `line` and a `branches` count of at least 1")
                continue
            where = f"{f}:{line}: unrecorded entry"
            if line in seen:
                errors.append(f"{where} is listed twice")
                continue
            seen.add(line)
            if not str(e.get("reason", "")).strip():
                errors.append(f"{where} has no reason")
            if not isinstance(tests, list) or not tests:
                errors.append(f"{where} names no test function")
            else:
                gone = [t for t in tests if t not in known_tests]
                if gone:
                    errors.append(f"{where} names test function(s) not found under test/: {', '.join(gone)}")
            left = unhit.get(f, {}).get(line, 0)
            if left < count:
                errors.append(f"{where} lists {count} branch(es) but the report leaves {left} unrecorded on that "
                              f"line: forge records it now, lower or remove the entry")
            skipped[f] = skipped.get(f, 0) + min(count, left)
    excluded = {f: len(v) for f, v in unreachable.items()}
    measured = {f: (found - min(excluded.get(f, 0) + skipped.get(f, 0), found - hit), hit)
                for f, (found, hit) in measured.items()}

    if args.update:
        updated = {}
        for f, (found, hit) in sorted(measured.items()):
            value = math.floor(percent(found, hit)) if found else 100
            updated[f] = max(floor, value, minimums.get(f, 0))
        config.pop("target", None)
        config["floor"] = floor
        config["files"] = updated
        args.config.write_text(json.dumps(config, indent=2) + "\n", encoding="utf8")
        minimums = updated
        print(f"coverage-gate: wrote {len(updated)} minimum(s) to {args.config}")

    lines = [f"branch coverage of src/ (minimum per file, never below the floor of {floor} %; unreachable and unrecorded "
             f"branches listed in the config leave the denominator)"]
    lines += [f"  FAIL  config: {e}" for e in errors]
    failures = len(errors)
    for f in sorted(set(measured) | set(minimums)):
        if f not in measured:
            lines.append(f"  FAIL  {f}: listed with minimum {minimums[f]} % but has no branch in the report")
            failures += 1
            continue
        found, hit = measured[f]
        value = percent(found, hit) if found else 100.0
        hit_note = f", {excluded[f]} unreachable left out" if f in excluded else ""
        if skipped.get(f):
            hit_note += f", {skipped[f]} unrecorded left out"
        if f not in minimums:
            lines.append(f"  FAIL  {f}: {value:6.2f} % ({hit}/{found}), no minimum listed in {args.config}")
            failures += 1
            continue
        minimum = minimums[f]
        if not isinstance(minimum, int) or not 0 <= minimum <= 100:
            lines.append(f"  FAIL  {f}: minimum {minimum!r} is not a whole percent between 0 and 100")
            failures += 1
            continue
        minimum = max(minimum, floor)
        if value + 1e-9 < minimum:
            lines.append(f"  FAIL  {f}: {value:6.2f} % ({hit}/{found}{hit_note}) < minimum {minimum} %")
            failures += 1
        else:
            lines.append(f"  ok    {f}: {value:6.2f} % ({hit}/{found}{hit_note}) >= minimum {minimum} %")
    total_found = sum(v[0] for v in measured.values())
    total_hit = sum(v[1] for v in measured.values())
    lines.append(f"total: {percent(total_found, total_hit):.2f} % ({total_hit}/{total_found}) over {len(measured)} file(s)")
    lines.append(f"coverage-gate: {'FAIL' if failures else 'pass'} ({failures} failing file(s))")
    text = "\n".join(lines)
    print(text)
    if args.summary:
        args.summary.write_text(text + "\n", encoding="utf8")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
