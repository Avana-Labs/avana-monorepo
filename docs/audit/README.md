# audit

Audit status and an index of the verification evidence for Avana's current core. The evidence lives next to the code it checks; this page points to it. Records about the code before the 2026-11-18 redesign were removed with that code.

## Audit status

Avana is going through an internal audit: an internal manual review of the code and an automated review. There has been no external audit yet. When those steps finish, the audit opens to external auditors and to the public.

The bug bounty has not started. It will be announced. Until then, report a vulnerability as [`SECURITY.md`](../../SECURITY.md) describes.

## Formal verification

| Evidence | Where |
|---|---|
| Certora confs, one per verified contract or harness | [`contracts/certora/conf/`](../../contracts/certora/conf/), specs in [`contracts/certora/specs/`](../../contracts/certora/specs/), rules and proof rule in [`contracts/certora/README.md`](../../contracts/certora/README.md) |
| Floor-credit proof | The LP-vault credit design record, [`contracts/design/vault.md`](../../contracts/design/vault.md) |
| Halmos checks | [`contracts/test/halmos/`](../../contracts/test/halmos/): the unwind arithmetic (`LPVaultUnwind`), the floor credit against its formula (`FloorCreditMath`) and the LoopHook fee (`LoopHookFee`); `halmos-bounds.json` lists no check cut short by a bound |

The Prover runs locally in WSL, not in CI; CI runs only the methods check (`certora/check-methods.py`, the `cvl` step of the fast security tier). `certoraMutate` also runs locally (`contracts/script/certora-mutate-local.sh`).

### Runs of 6 Dec 2026

Code `2ac985b` throughout: the commits run below change tests, specs and CI only, not `src/`. Certora ran locally in WSL on `test/kill-survivors`; the spec commit is given where the spec changed that day.

| Run | Result |
|---|---|
| Certora `PlatformFlow` `loopCallbacksKeepSupplyBacked` at `loop_iter` 3 | Proved, all four loop callbacks including `withdrawForLoop` (vacuous at `loop_iter` 1); `PlatformFlow` is now 6 of 6 |
| Certora `VaultToken`, `Hub`, `AaveAdapterRouting`, `LPOracle` | 7 of 7, 2 of 2, 3 of 3, 19 of 19; the first recorded proofs of these confs |
| Certora `AaveAdapterAccounts` (spec `b1bf1d1f`) | 5 of 5, the first recorded proof. The first runs failed on spec drift, none a code bug: the router's wallet suffix, the loop callbacks (vacuous with no open loop) and `withdraw`'s new `settleWithdrawal` call, which was havocking the adapter's storage. Fixed in the spec only |
| Certora `RiskModuleBands` (spec `ceba4ad1`) | 9 of 9, the first recorded proof. The first run failed 3 rules on spec drift, none a code bug: the spec predated re-listing a pool. A new rule covers the re-listing |
| Certora `LiquidationMath`, `LoopHook` (reruns after the code changes of 2 Dec) | 6 of 6, 18 of 18 |
| Certora `FloorCreditMath` (spec `be06c589`) | 23 of 23. The two side superadditivity rules ran past 20 minutes and were split into two lemmas and a linear step (2 rules added) |
| Certora `LPOracleSummaries`, `LPOracleSummariesPrecise` | 5 of 21 and 0 of 4. With WSL raised to 7 GB for one run, the `mulDiv` integer-mode rules proved (`ozMulDivIsFloor`, `fullMathMulDivIsFloor` and their lemmas); they rest on the word-mode facts, not yet proved (20 minutes per pair at 4 GB). The 16 `sqrt` band rules did not finish and are not split further (every step is inside OpenZeppelin's bytecode); the `sqrt` summary LPOracle's proofs use is tested, not proved, by the differential fuzz tests `testFuzz_ozSqrt_isTheIntegerSquareRoot` and `testFuzz_ozSqrt_exactAroundPerfectSquares`. Decided 6 Dec 2026: no rewrite of the library for the Prover |
| Certora mutation testing, a local trial (Gambit from certora-cli 8.20.3, 5 mutants per file, seed 0, on `c1b8478e`) | 2 of 15 caught. `VaultToken` on `VaultToken.sol`: 2 of 5; the 3 survivors (the hub not set, `addValidProxy`'s zero check, a burn from any holder) are outside the spec's rules and each is caught by `test/unit/VaultToken.unit.t.sol`. `LiquidationMath` on `LiquidationMath.sol`: 0 of 5, all in `value` and the price conversions, which the spec's three rules do not cover; the Foundry Gambit layer for the file passed. `RiskModuleBands` on `BandMath.sol`: 0 of 5; 3 are in `unitDecimals`, which the spec summarizes, 1 removes the int24 lower-bound guard, and 1 moves the Custom range band off the listing tick while it still contains the listing price, so the spec states the band's safety but not its placement. The two spec gaps are closed in `c3a40653` (below) |
| Certora `VaultToken`, `RiskModuleBands` with the rules for those gaps (spec `c3a40653`) | 8 of 8 and 10 of 10, with `burnOnlyFromProxyOrLiquidationModule` and `listPoolCustomBandAroundListingTick`. The same mutants rerun: `VaultToken` 3 of 5 caught and `RiskModuleBands` 1 of 5, each new rule catching the mutant it targets. Still surviving: the hub left unset and `addValidProxy`'s zero check (both caught by the unit tests), three mutants in the summarized `unitDecimals`, and the int24 guard in `_clamp`, which only shapes a revert's data |
| Certora rules for the remaining survivors (spec `b12ab759`, `66593832`, code `2ac985b`) | `LiquidationMath` 8 of 8 (a whole token's USD and debt value at its price), `VaultToken` 10 of 10 (`hubIsSet`, `addValidProxyRefusesReservedAddresses`) and a new `BandMath` conf, 1 of 1 (the unit-decimals search over ghost price functions). The same mutants rerun: `LiquidationMath` 5 of 5 caught, `VaultToken` 5 of 5, `BandMath.sol` 3 of 5 by `BandMath` and 1 more by `RiskModuleBands`: 14 of 15 by Certora. The last, `_clamp`'s int24 guard, changes only a refused band's revert data; a rule on it held vacuously (the Prover does not reach a caught revert's data) and was dropped, and `test_listPool_bandPastTheTickRangeReportsClampedEdges` fails on the mutant |
| Mutation gate on `test/kill-survivors` `b3973cfc` ([run 47619978113](https://github.com/Avana-Labs/avana-monorepo/actions/runs/47619978113)) | Passed, 221 of 221 jobs: slither-mutate 156, Gambit 22, Necessist 38. The 10 Gambit survivors of the previous run are killed by the tests of `76ae8a82` and `b3973cfc` |
| Slow tier on `fix/mutation-gate-setup` `db886db8` ([run 47619491045](https://github.com/Avana-Labs/avana-monorepo/actions/runs/47619491045)) | Echidna and Medusa passed. hevm passed except three tool limits: `LoopExecutor` killed at the 14 GB memory cap, and AaveAdapter's `close`, `deleverage` and `loop`, whose nested struct-array parameters hevm 0.58 cannot parse. Halmos passed except `check_toFeeE6BoundedAndMonotone`, which ran out of its hour with no counterexample; split in `c1b8478e`, both checks pass locally (0.3 s and 6.5 minutes, z3). Mythril: 5 new findings, triaged below |
| Mythril findings, triaged and accepted 6 Dec 2026 | None is a bug; each is accepted in `.github/security/mythril-triage.json` with the reviewed file's hash. Medium SWC-123 in `LoopHook` (`8e0913686c5ceb10`, `setVolatileFeeConfig`) and `RiskModule` (`c3c68a67f555b4bb`, `removeDebtReserve`): Mythril runs the contract at address 0x0 with zero storage, so the AccessManaged authority is the contract itself and the access check reverts in its own dispatcher; the caller is refused, as it is with the deployed AccessManager. Medium SWC-123 in `AvanaUmbrellaLogic` (`37be37a70573e7cc`, `checkOffsetWithdrawal` and `openDeficit`): the library is run on its own at 0x0 with a zero hub, so its calls to the Umbrella and the Hub land in its own dispatcher; deployed it runs by delegatecall from the Umbrella, and both functions are views. Low SWC-113 in `AvanaUmbrellaLogic` (`ef6245780331fdea`, `paymentFor`): two view calls to the governance-configured Hub, and a revert undoes the whole transaction |

### Latest local runs (2 and 3 Dec 2026)

After the fixes for internal security review findings S-01 (an unwind never removes more credit than the liquidation seized) and S-02 (the deficit a paid cover is worth is reserved in the Umbrella before the settlement):

| Run | Result |
|---|---|
| Certora `LPVaultV2`, `LPVaultV3` | 15 of 15, 8 of 8 |
| Certora `LiquidationValue`, `LiquidationRemainder`, `LiquidationSettlement` | 3 of 3, 2 of 2, 3 of 3 |
| Certora `LiquidationAaveCall` (on `2ac985b`) | 2 of 2 |
| Certora `RiskModuleActivation` (spec `afb542c`, code `2ac985b`, 3 Dec) | 12 of 12, the first recorded proof of this conf. The first run failed 5 rules on spec drift, none a code bug: the spec predated re-listing, `setFee`'s off switch and the fee recipient and deficit settler setters, and did not model Aave V4's reserve asset IDs. Fixed in the spec only |
| Certora `PlatformFlow` (on `2ac985b`, 3 Dec) | 5 of 6. The first run failed 4 rules on model gaps, none a code bug: the router's wallet suffix, a havoced ghost and the loop callbacks' authorization; fixed in the spec, with the router path covered by the `AvanaBorrowRouter` unit tests. `loopCallbacksKeepSupplyBacked` is pending: vacuous on `withdrawForLoop` at `loop_iter` 1, rerun post-deploy at `loop_iter` 3 |
| Certora `FloorCreditMath` (on `2ac985b`, 3 Dec) | 7 of 21: the band-edge bounds and monotonicity in L, split into lemma rules after the unsplit rules ran 18 minutes without finishing. The other 14 rules are post-deploy |
| Fast security tier (on `2ac985b`): format, file sizes, licences, `forge lint`, warnings-denied build with size limits, methods check, solhint, Slither, slither-check-upgradeability, Aderyn, Semgrep, 4naly3er, storage layout | Every step passed; each analyzer 0 blocking with no stale triage entry (Slither 212 accepted, Aderyn 97, Semgrep 26, 4naly3er 159) |
| Gitleaks over the 302 commits on `test-hardening` since `main` (to `2ac985b`) | No leaks |
| Certora `AvanaUmbrella` | 14 of 14 |
| Halmos `LPVaultUnwind` | 4 of 4: two lemmas on products and two final steps in linear arithmetic, each final step shown non-vacuous; `DIV` and `MOD` are taken as the EVM defines them |
| Halmos `FloorCreditMath` | 1 of 1 |

Every other conf's status is in its row of [`contracts/certora/README.md`](../../contracts/certora/README.md).

## CI gates

| Workflow | When | What it runs |
|---|---|---|
| [`contracts.yml`](../../.github/workflows/contracts.yml), fast | Every pull request that touches `contracts/` | Format, lint and build; the ci test profile in 3 shards (fuzz 1,000 runs, invariants 64 at depth 64); gas snapshots; the generated-ABI check; the fast security tier when `contracts/src/` changes |
| `contracts.yml`, full | By hand | The ci profile in 10 shards (fuzz 10,000 runs, invariants 1,000 at depth 100), gas, ABIs, branch coverage and the fast security tier |
| `contracts.yml`, long | By hand: after a large protocol change and on a release tag's commit | The full suite plus the deep invariant campaign, the Ethereum and Base fork tests, the FFI differential suite and SMTChecker, one target per job |
| [`security-slow.yml`](../../.github/workflows/security-slow.yml) | By hand | Echidna, Medusa, Halmos, hevm and Mythril, one job per target (`contracts/script/security-slow.sh`); `campaign` runs a layer's pre-audit fuzzing campaign |
| [`mutation-gate.yml`](../../.github/workflows/mutation-gate.yml) | By hand | slither-mutate, Gambit and Necessist per layer (`.github/security/mutation-layers.json`); `mutation-summary` passes only when every job passed |

The fast security tier is `contracts/script/security-fast.sh`: format, file sizes, licence headers, `forge lint`, a warnings-denied build with size limits, the Certora methods check, solhint, Slither, slither-check-upgradeability, Aderyn, Semgrep, 4naly3er and the storage-layout check. Each tool's gate and severity are listed at the top of the script.

## Triage and thresholds

A finding at or above a tool's gate fails its step unless an entry in the tool's triage file accepts it with a reason. All files are in [`.github/security/`](../../.github/security/):

| File | Tool |
|---|---|
| `slither-triage.json`, `slither-upgradeability-triage.json` | Slither, slither-check-upgradeability |
| `aderyn-triage.json` | Aderyn |
| `semgrep-triage.json` | Semgrep |
| `4naly3er-triage.json` | 4naly3er |
| `mythril-triage.json`, `mythril.conf` | Mythril |
| `slither-mutate-triage.json`, `gambit-triage.json`, `necessist-triage.json` | Mutation gates |
| `mutation-layers.json` | Which contracts and tests each mutation layer covers |
| `halmos-bounds.json` | Halmos checks allowed to stop at their bound (must list none) |
| [`coverage-thresholds.json`](../../.github/security/coverage-thresholds.json) | Branch-coverage minimum per `src/` file (floor 80%; every file is set at 100%), with each unreachable branch and its reason (`contracts/script/coverage-gate.py`) |
| `size-margins.json` | Contract-size margins |
| `licence-allowlist.txt` | Licence identifiers allowed on ported files |
