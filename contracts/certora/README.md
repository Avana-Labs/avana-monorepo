# Certora rules

CVL rules for the Avana core. Run locally in WSL; not run in CI. CI runs the methods check only (`check-methods.py`).

## Proof rule

1. **Small proven steps.** Each nonlinear fact is its own rule. The main rule requires those facts by name and asserts only the linear step.
2. **Exact-math summaries.** `mulDiv` and `sqrt` are summarized as exact floor division and integer square root. Each summary is checked once against the library bytecode in `LPOracleSummaries.spec`, then reused; the `sqrt` summary is so far tested by differential fuzzing, not proved (row `LPOracleSummaries` below).
3. **Stop and split.** A rule stuck for 30–60 minutes is stopped and split into smaller steps. It is never rerun unchanged.
4. **Slow tests too.** A slow Foundry, Halmos or fuzz test is split the same way.
5. **Local only.** Certora runs in WSL on a developer machine. CI runs only the methods check (`check-methods.py`).

## Confs

| Conf | Verifies | Spec | Rules |
|---|---|---|---|
| `AaveAdapterAccounts` | AaveAdapter | Proved 5 of 5 (local run of 6 Dec 2026, code `2ac985b`, spec `b1bf1d1f`; the first recorded proof of this conf): pledge into the routed market, only the position's owner changes it, a borrow draws only on the caller's own account, one account per wallet and market, created only for the caller. The first runs failed on spec drift, none a code bug: a call from `ROUTER` acts for the calldata's wallet suffix (now excluded, covered by the `AaveAdapter.Router` unit tests), the loop callbacks need an open loop authorization (now filtered, proved in `PlatformFlow`), and `withdraw`'s new `settleWithdrawal` call was havocking the adapter's storage (now NONDET) | 5 |
| `AaveAdapterRouting` | RiskModuleHarness | Proved 3 of 3 (local run of 6 Dec 2026, code `2ac985b`; the first recorded proof of this conf): `routeOf` picks the one market the ticks fit | 3 |
| `RiskModuleBands` | RiskModuleHarness | Proved 10 of 10 (local run of 6 Dec 2026, code `2ac985b`, spec `c3a40653`; the first recorded proof of this conf): band edges and spacing on a pool's first listing, and a re-listing (new rule `listPoolRelistingKeepsFullRange`) keeps the Full range market and the pool's route, with its Custom range band inside the usable ticks; and the Custom range band is the width around the listing tick, rounded outward (new rule `listPoolCustomBandAroundListingTick`, from the certoraMutate trial). The first run failed 3 rules on spec drift, none a code bug: the spec predated re-listing | 10 |
| `BandMath` | BandMathHarness | Proved 1 of 1 (local run of 6 Dec 2026, code `2ac985b`, spec `66593832`; new conf): the unit-decimals search returns the fewest decimals in [6, 18] at which a whole vault token is worth $1, with the price arithmetic as ghost functions. The ticks a refused band reports are left to `test_listPool_bandPastTheTickRangeReportsClampedEdges`: the Prover does not reach a caught revert's data | 1 |
| `RiskModuleActivation` | RiskModuleHarness | Proved 12 of 12 (local run of 3 Dec 2026, spec `afb542c` on code `2ac985b`; the first recorded proof of this conf): listing and re-listing, activation checks, liquidation settings copied from the reference Spoke, setter authority including the fee recipient and deficit settler setters | 12 |
| `LPVaultV2` | UniswapV2Integration | Proved 15 of 15 (local run of 2 Dec 2026, after security review S-01): record identity, the per-pledge LP record, credit = liquidity, an unwind burns at most the record's share, NFT and LP moves | 15 |
| `LPVaultV3` | UniswapV3Integration | Proved 8 of 8 (local run of 2 Dec 2026, after security review S-01): record identity, credit within the floor credit, NFT and liquidity moves | 8 |
| `FloorCreditMath` | FloorCreditMathHarness | Proved 23 of 23 (local run of 6 Dec 2026, code `2ac985b`, spec `be06c589`): the band-edge bounds, monotonicity and superadditivity in L, value at every price in the band, the revert rule, and their lemmas. `token0SideSuperadditive` and `token1SideSuperadditive` ran past 20 minutes as chains of asserted steps and were split into two new lemmas (`floorSuperadditive`, `productDistributes`) and a linear final step; the split rules proved in about a minute. Floor credit bounds ([proof](../design/vault.md#appendix-floor-credit-proof)) | 23 |
| `VaultToken` | VaultToken | Proved 10 of 10 (local run of 6 Dec 2026, code `2ac985b`, spec `b12ab759`): mint, burn, a burn only from a proxy or the LiquidationModule, the transfer path rule, the Hub set at construction (`hubIsSet`) and no proxy at a reserved address (`addValidProxyRefusesReservedAddresses`) | 10 |
| `LPOracle` | LPOracleHarness | Proved 19 of 19 (local run of 6 Dec 2026, code `2ac985b`; the first recorded proof of this conf): price steps of `LPPriceMath` | 19 |
| `LPOracleSummaries` | LPOracleSummariesHarness | 5 of 21 proved (local run of 6 Dec 2026, code `2ac985b`, WSL raised to 7 GB for this run): `mul512IsProduct`, `floorFromRemainder`, `floorDivAtLeast`, `ozMulDivIsFloor` and `fullMathMulDivIsFloor`, in the first 5 minutes; each `mulDiv` floor rule rests on the word-mode facts of `LPOracleSummariesPrecise`, not yet proved. The 16 `sqrt` band rules had not finished after 14 minutes and were stopped. They are not split further: every step of `Math.sqrt` (its estimate and six Newton steps) is inside the library bytecode, and its division by a symbolic value is what the solvers cannot take at 256 bits. The `sqrt` summary is tested, not proved: `testFuzz_ozSqrt_isTheIntegerSquareRoot` and `testFuzz_ozSqrt_exactAroundPerfectSquares` (test/differential/MathSummaries.differential.t.sol) check it against the library. The rules stay for a larger machine. `mulDiv` and `sqrt` summaries, integer mode | 5 of 21 |
| `LPOracleSummariesPrecise` | LPOracleSummariesHarness | 0 of 4 (local run of 6 Dec 2026, code `2ac985b`): the two revert rules ran out of a 20-minute run, and the two remainder rules were stopped at 17 minutes. Not yet proved on any machine. `mulDiv` limb facts, word mode | 0 of 4 |
| `LiquidationMath` | LiquidationMathHarness | Proved 8 of 8 (local run of 6 Dec 2026, code `2ac985b`, spec `b12ab759`): unwind bound, fee share of the bonus, fee part, their lemmas, and a whole token's USD and debt value at its price (`valueOfWholeTokensIsTheirPrice`, `debtValueOfWholeTokensIsItsPrice`) | 8 |
| `LiquidationAaveCall` | LiquidationModuleHarness | Proved 2 of 2 (local run of 2 Dec 2026 on `2ac985b`, after security reviews S-01 and S-02): one Aave `liquidationCall` with a seizure, the 20% fee in a liquidation | 2 of 10 |
| `LiquidationRemainder` | LiquidationModuleHarness | Proved 2 of 2 (local run of 2 Dec 2026, after security reviews S-01 and S-02): deficit cover of an emptied account only on a deficit, to the fee recipient | 2 of 10 |
| `LiquidationSettlement` | LiquidationModuleHarness | Proved 3 of 3 (local run of 2 Dec 2026, after security reviews S-01 and S-02): settlement of every borrowed reserve, only on a deficit; a deficit reserved in the Umbrella only for a paid cover | 3 of 10 |
| `LiquidationValue` | LiquidationModuleHarness | Proved 3 of 3 (local run of 2 Dec 2026, after security reviews S-01 and S-02): payout split, every unwound token paid out, no value left in the module, credit unwound within the credit seized unless the record is emptied | 3 of 10 |
| `PlatformFlow` | AaveAdapter | Proved 6 of 6 (local runs of 3 Dec 2026 on `2ac985b`, at `loop_iter` 1, and of 6 Dec 2026 on code `2ac985b` for `loopCallbacksKeepSupplyBacked` at `loop_iter` 3; the router path is covered by the `AvanaBorrowRouter` unit tests): supply backed by credit; pledge, borrow, repay, release; pledge, borrow, liquidate, withdraw; the loop callbacks keep supply backed, all four including `withdrawForLoop`, which was vacuous at `loop_iter` 1 | 6 |
| `Hub` | Aave V4 HubInstance (`a3ef63e`) | Proved 2 of 2 (local run of 6 Dec 2026, code `2ac985b`; the first recorded proof of this conf): vault-token asset: added assets equal added shares | 2 |
| `AvanaUmbrella` | AvanaUmbrella | Proved 14 of 14 (local run of 2 Dec 2026, after security review S-02): escrowed offset paths, offset falls only by coverage or notice, stake-token creation keeps offsets and escrow, increase within the escrow, notice on reductions and withdrawals, offset manager authority; the deficit reservation is booked into the pending deficit, falls only by coverage or expiry, stays pending until it expires, is left out of the slashable deficit, and its window stays within one hour and seven days | 14 |
| `LoopHook` | LoopHookHarness | Proved 18 of 18 (local run of 6 Dec 2026, code `2ac985b`, rerun after the code changes of 2 Dec): v4 callbacks only from the PoolManager, the swap pays `quoteFee` within `MAX_FEE_E6`, per-block fee state, liquidity only inside an active band, setter authority, fee mode never removed, observed adds only grow | 18 |

Shared models in `specs/setup/`: `AuthorityModel` (AccessManager decisions), `Erc20Model` (standard ERC-20 tokens), `TransientModel` (empty transient storage at rule start). Harnesses live in `test/utils/harness/`.

## Settings

Every conf: `solc-0.8.28`, `cancun`, `solc_optimize 10000` (LoopHook: via-IR at 200 runs, the `foundry.toml` compilation restriction for `src/hooks/LoopHook.sol`), `packages` from `remappings.txt`, `rule_sanity: basic` (a vacuous rule fails). Loop bounds, hashing bounds and prover arguments are set per conf with their reason inline.

## Running (WSL)

Requirements: Java 21, `solc-0.8.28` on `PATH`, `forge soldeer install`, and either certora-cli 8.20.3 (`.venv`, `CERTORAKEY` set) or a locally built Prover.

```bash
cd contracts
python3 certora/check-methods.py                                  # methods blocks against the ABIs
certoraRun certora/conf/VaultToken.conf --compilation_steps_only  # compile and type-check only
certoraRun certora/conf/LPOracle.conf                             # every rule of one conf
certoraRun certora/conf/LPOracle.conf --rule <name>               # one rule
```

Mutation testing (`certoraMutate`) also runs locally: `script/certora-mutate-local.sh <Conf>...`. A first local trial (6 Dec 2026, 5 Gambit mutants per file on `VaultToken`, `LiquidationMath` and `RiskModuleBands`) caught 2 of 15, and 14 of 15 after the rules for the gaps it showed (`c3a40653`, `b12ab759`, `66593832`, with the new `BandMath` conf); the last survivor, in a refused band's revert data, is caught by a unit test. The details are in [`docs/audit/README.md`](../../docs/audit/README.md#runs-of-6-dec-2026).
