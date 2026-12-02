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
| `AaveAdapterAccounts` | AaveAdapter | Account proxies, pledge into the routed market | 5 |
| `AaveAdapterRouting` | RiskModuleHarness | `routeOf` picks the one market the ticks fit | 3 |
| `RiskModuleBands` | RiskModuleHarness | Band edges and spacing | 8 |
| `RiskModuleActivation` | RiskModuleHarness | Listing and activation checks, liquidation settings copied from the reference Spoke, setter authority | 12 |
| `LPVaultV2` | UniswapV2Integration | Record identity, the per-pledge LP record, credit = liquidity, NFT and LP moves | 15 |
| `LPVaultV3` | UniswapV3Integration | Record identity, credit within the floor credit, NFT and liquidity moves | 8 |
| `FloorCreditMath` | FloorCreditMathHarness | Floor credit bounds ([proof](../design/vault.md#appendix-floor-credit-proof)), superadditivity | 17 |
| `VaultToken` | VaultToken | Mint, burn and the transfer path rule | 7 |
| `LPOracle` | LPOracleHarness | Price steps of `LPPriceMath` | 17 |
| `LPOracleSummaries` | LPOracleSummariesHarness | `mulDiv` and `sqrt` summaries, integer mode | 16 |
| `LPOracleSummariesPrecise` | LPOracleSummariesHarness | `mulDiv` limb facts, word mode | 2 of 16 |
| `LiquidationMath` | LiquidationMathHarness | Proved 6 of 6 (local run of 1 Dec 2026): unwind bound, fee share of the bonus, fee part, their lemmas | 6 |
| `LiquidationAaveCall` | LiquidationModuleHarness | Proved 2 of 2 (local run of 1 Dec 2026, before the deficit cover was capped at the deficit; to be run again): one Aave `liquidationCall` with a seizure, the 20% fee in a liquidation | 2 of 8 |
| `LiquidationRemainder` | LiquidationModuleHarness | Proved 2 of 2 (local run of 1 Dec 2026, before the deficit cover was capped at the deficit; to be run again): deficit cover of an emptied account only on a deficit, to the fee recipient | 2 of 8 |
| `LiquidationSettlement` | LiquidationModuleHarness | Proved 2 of 2 (local run of 1 Dec 2026, before the deficit cover was capped at the deficit; to be run again): settlement of every borrowed reserve, only on a deficit | 2 of 8 |
| `LiquidationValue` | LiquidationModuleHarness | Proved 2 of 2 (local run of 1 Dec 2026, before the deficit cover was capped at the deficit; to be run again): payout split, every unwound token paid out, no value left in the module | 2 of 8 |
| `PlatformFlow` | AaveAdapter | Supply backed by credit; pledge, borrow, repay, release; pledge, borrow, liquidate, withdraw | 5 |
| `Hub` | Aave V4 HubInstance (`a3ef63e`) | Vault-token asset: added assets equal added shares | 2 |
| `AvanaUmbrella` | AvanaUmbrella | Escrowed offset paths, offset falls only by coverage or notice, stake-token creation keeps offsets and escrow, increase within the escrow, notice on reductions and withdrawals, offset manager authority | 9 |
| `LoopHook` | LoopHookHarness | v4 callbacks only from the PoolManager, the swap pays `quoteFee` within `MAX_FEE_E6`, per-block fee state, liquidity only inside an active band, setter authority, fee mode never removed, observed adds only grow | 19 |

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
