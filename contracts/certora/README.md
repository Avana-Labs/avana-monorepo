# Certora rules

CVL rules for the Avana core. Run locally in WSL; not run in CI. CI runs the methods check only (`check-methods.py`).

## Proof rule

1. **Small proven steps.** Each nonlinear fact is its own rule. The main rule requires those facts by name and asserts only the linear step.
2. **Exact-math summaries.** `mulDiv` and `sqrt` are summarized as exact floor division and integer square root. Each summary is proved once against the library bytecode in `LPOracleSummaries.spec`, then reused.
3. **Stop and split.** A rule stuck for 30–60 minutes is stopped and split into smaller steps. It is never rerun unchanged.
4. **Slow tests too.** A slow Foundry, Halmos or fuzz test is split the same way.
5. **Local only.** Certora runs in WSL on a developer machine. CI runs only the methods check (`check-methods.py`).

## Confs

| Conf | Verifies | Spec | Rules |
|---|---|---|---|
| `AaveAdapterAccounts` | AaveAdapter | Not yet run on `2ac985b`: account proxies, pledge into the routed market | 5 |
| `AaveAdapterRouting` | RiskModuleHarness | Not yet run on `2ac985b`: `routeOf` picks the one market the ticks fit | 3 |
| `RiskModuleBands` | RiskModuleHarness | Not yet run on `2ac985b`: band edges and spacing | 8 |
| `RiskModuleActivation` | RiskModuleHarness | Proved 12 of 12 (local run of 3 Dec 2026, spec `afb542c` on code `2ac985b`; the first recorded proof of this conf): listing and re-listing, activation checks, liquidation settings copied from the reference Spoke, setter authority including the fee recipient and deficit settler setters | 12 |
| `LPVaultV2` | UniswapV2Integration | Proved 15 of 15 (local run of 2 Dec 2026, after security review S-01): record identity, the per-pledge LP record, credit = liquidity, an unwind burns at most the record's share, NFT and LP moves | 15 |
| `LPVaultV3` | UniswapV3Integration | Proved 8 of 8 (local run of 2 Dec 2026, after security review S-01): record identity, credit within the floor credit, NFT and liquidity moves | 8 |
| `FloorCreditMath` | FloorCreditMathHarness | Proved 7 of 21 (local run of 3 Dec 2026 on `2ac985b`): the band-edge bounds, monotonicity in L and the four division and product lemmas they take their steps from. The other 14 (superadditivity, value at every price, the revert rule) are not yet run on `2ac985b`; a full run did not finish in 10 minutes and is post-deploy. Floor credit bounds ([proof](../design/vault.md#appendix-floor-credit-proof)), superadditivity | 21 |
| `VaultToken` | VaultToken | Not yet run on `2ac985b`: mint, burn and the transfer path rule | 7 |
| `LPOracle` | LPOracleHarness | Not yet run on `2ac985b`: price steps of `LPPriceMath` | 17 |
| `LPOracleSummaries` | LPOracleSummariesHarness | Not yet run on `2ac985b`: `mulDiv` and `sqrt` summaries, integer mode | 16 |
| `LPOracleSummariesPrecise` | LPOracleSummariesHarness | Not yet run on `2ac985b`: `mulDiv` limb facts, word mode | 2 of 16 |
| `LiquidationMath` | LiquidationMathHarness | Proved 6 of 6 in a local run before the code changes of 2 Dec 2026, not yet run on `2ac985b`: unwind bound, fee share of the bonus, fee part, their lemmas | 6 |
| `LiquidationAaveCall` | LiquidationModuleHarness | Proved 2 of 2 (local run of 2 Dec 2026 on `2ac985b`, after security reviews S-01 and S-02): one Aave `liquidationCall` with a seizure, the 20% fee in a liquidation | 2 of 10 |
| `LiquidationRemainder` | LiquidationModuleHarness | Proved 2 of 2 (local run of 2 Dec 2026, after security reviews S-01 and S-02): deficit cover of an emptied account only on a deficit, to the fee recipient | 2 of 10 |
| `LiquidationSettlement` | LiquidationModuleHarness | Proved 3 of 3 (local run of 2 Dec 2026, after security reviews S-01 and S-02): settlement of every borrowed reserve, only on a deficit; a deficit reserved in the Umbrella only for a paid cover | 3 of 10 |
| `LiquidationValue` | LiquidationModuleHarness | Proved 3 of 3 (local run of 2 Dec 2026, after security reviews S-01 and S-02): payout split, every unwound token paid out, no value left in the module, credit unwound within the credit seized unless the record is emptied | 3 of 10 |
| `LiquidationRemint` | LiquidationModuleHarness | Not yet run (written 17 Dec 2026): a consumption spends exactly its amount of the re-mint entitlement and never more; a withdrawal's settlement never creates an entitlement and leaves it within the credit left; both only for the account's own adapter and market | 3 |
| `PlatformFlow` | AaveAdapter | Proved 5 of 6 (local runs of 3 Dec 2026 on `2ac985b`, at `loop_iter` 1; the router path is covered by the `AvanaBorrowRouter` unit tests): supply backed by credit; pledge, borrow, repay, release; pledge, borrow, liquidate, withdraw. `loopCallbacksKeepSupplyBacked` is pending: at `loop_iter` 1 it was vacuous on `withdrawForLoop`, whose call kinds need three loop iterations; the conf now sets 3 and the rule is not yet run on `2ac985b` | 6 |
| `Hub` | Aave V4 HubInstance (`a3ef63e`) | Not yet run on `2ac985b`: vault-token asset: added assets equal added shares | 2 |
| `AvanaUmbrella` | AvanaUmbrella | Proved 14 of 14 (local run of 2 Dec 2026, after security review S-02): escrowed offset paths, offset falls only by coverage or notice, stake-token creation keeps offsets and escrow, increase within the escrow, notice on reductions and withdrawals, offset manager authority; the deficit reservation is booked into the pending deficit, falls only by coverage or expiry, stays pending until it expires, is left out of the slashable deficit, and its window stays within one hour and seven days | 14 |
| `LoopHook` | LoopHookHarness | Proved 18 of 18 in a local run before the code changes of 2 Dec 2026, not yet run on `2ac985b`: v4 callbacks only from the PoolManager, the swap pays `quoteFee` within `MAX_FEE_E6`, per-block fee state, liquidity only inside an active band, setter authority, fee mode never removed, observed adds only grow | 18 |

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

Mutation testing (`certoraMutate`) also runs locally: `script/certora-mutate-local.sh <Conf>...`.
