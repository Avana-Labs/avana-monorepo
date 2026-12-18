# Adversarial review of the contracts, December 2026

Scope: `contracts/src` at `9dd81fe9`. Method: every contract read against its NatSpec and `design/*.md`, each suspicion
turned into a test, long-running suites checked for vacuity. Severity: High (fund loss), Medium (broken check or
accounting), Low (edge case with a bounded effect), Info.

## Result

No High, Medium or Low finding. No contract source was changed. Every scenario below was tried and is refused or
harmless; the test named is the evidence.

## Findings

| ID | Severity | Where | Scenario | Evidence | Status |
|---|---|---|---|---|---|
| I-1 | Info | `LPVault.sol:186`, `LiquidationModule.sol:95` | A liquidation that empties an account leaves its position records in place with zero credit. An account at `MAX_POSITIONS` cannot pledge again until the owner withdraws the emptied NFTs. | `test_maxEqualPositions_emptyingLiquidationFitsTheTransactionGasCap` (16 records, credit 0 after the call) | By design: the NFTs and their held fees stay the borrower's. Worth one line in the UI. |
| I-2 | Info | `AaveConfigLogic.checkCollateralConfig`, `AaveAdapterLogic.sol:56` | The vault-token reserve's `receiveSharesEnabled` is rechecked only on a borrow and a supply sync. If Aave governance enables it, an outside liquidator can receive Aave shares instead of vault tokens and bypass the LiquidationModule until the next borrow. | Read of the pinned Aave V4 `a3ef63e` | Governance risk, not reachable by a user. Monitor the reserve config. |
| I-3 | Info | `RiskModule.sol` | A market cannot be deactivated in the RiskModule; stopping one relies on Aave's freeze and collateral factor. | `test_freezeAndCfZero_blockNewCollateralAndBorrows_keepExitsOpen` | By design. |
| I-4 | Info | `FloorCreditMath.sol:63` | Credit rounds down twice per side. For a band whose token0 amount per unit is below one raw unit, one pledge can lose more than one credit unit to rounding. The loss is always the user's, never the protocol's. | `testFuzz_creditSuperadditiveInLiquidity`, `testFuzz_creditRoundsDown` | Safe direction. |
| I-5 | Info | `UmbrellaBase.sol:30`, `UmbrellaStkManager.sol:84` | `COVERAGE_NOTICE` is a constant 22 days, chosen to exceed the stake token's 20-day cooldown plus 2-day unstake window (set in `12_DeployUmbrella.s.sol`). Nothing ties the two: the admin can raise a stake token's cooldown above the notice, and a staker could then no longer exit before new coverage starts. Lowering the cooldown, as the to-do list considers for the testnet, keeps the notice longer than the exit and is safe on this point. | Read of the code; no test | Governance setting. Keep cooldown plus window at or below 22 days. |
| I-6 | Info | `UmbrellaBase.sol:30`, `UmbrellaConfigurationV4.sol:402` | The 20-day cooldown and 2-day unstake window are Aave's own Umbrella values, so they are kept. `COVERAGE_NOTICE` (22 days) equals their sum; it is not longer, as the comment on line 29 says. A staker who does not want a newly covered Spoke therefore has `COVERAGE_NOTICE - cooldown`, 2 days, to start the cooldown: started later, it ends after the Spoke can be slashed. The unstake window adds nothing to that margin. Within it every staker is out whole; a slash for an older Spoke in between neither resets nor blocks a cooldown; a missed window is reopened by a new cooldown. | `AvanaUmbrella.StakerExit.unit.t.sol` (7 tests, one fuzzed over any durations within the notice) | By design. Announce a new coverage when it is scheduled, since stakers have 2 days to react. |
| I-7 | Info | `script/deploy/lib/DeploymentOutput.sol` (deploy script, not contract source) | Running `03-avana` again on a longer config, the way a deployment in pieces does, rewrote `deployedAtBlock` in `avana.json` with the block of the rerun. Nothing in the repository reads the field (the manifest takes each contract's block from the chain), so no effect was found. | `DeployInPieces.integration.t.sol` (failed on it) | Fixed in `8f5338da`: a rerun keeps the first block. |

## Mainnet fork: real pools, real prices

`test/fork/RealPools.fork.t.sol` runs the same 15 tests on three live Ethereum pools at the pinned block (26,475,175):
Uniswap v3 USDC/WETH 0.05%, Uniswap v4 ETH/USDC 0.05% (native ETH, no hook) and the Uniswap v2 USDC/WETH pair. Aave V4
is the pinned release deployed on the fork, priced by Chainlink's own USDC/USD and ETH/USD feeds; the RiskModule,
LiquidationModule, AaveAdapter, vault tokens and LPOracles are the real contracts. 45 tests pass. No finding.

| Question | What the test does | Result |
|---|---|---|
| Is a real LP priced right? | A $100,000 full-range position: the LPOracle's value against what the position withdraws from the pool, both at Chainlink's prices | v3 99,928.06 against 99,928.10; v4 99,935.22 against 99,935.25; v2 100,033.36 against 100,033.38. Never above, within 0.0001% |
| Other ranges | A position on the exact custom band, one around the price, one wholly above and one wholly below it | Each valued at or below what it withdraws |
| Flash loan, sandwich, spot move | The pool is pushed 30% up and 30% down, with a position pledged before the move and another pledged into it, and again around a liquidation | Aave's collateral value does not move; the position pledged into the moved pool is credited less than it cost and stays covered once the price is back; the liquidator is still paid at least the debt |
| Donations | A stranger gives tokens and liquidity to the pledged position, the pool and the vault | No credit, no collateral |
| Uncollected fees | A pledged position earns swap fees | They are its owner's and never count as collateral |
| Borrowing | Borrow 99.9% of the LTV of the oracle value, then 0.2% more | Aave pays out real USDC at a health factor of 1.001, and refuses the rest |
| Any wallet | A fresh wallet, and a position that already existed on mainnet (pledged by its real owner) | Pledge, borrow, repay, NFT back |
| Liquidation | Full range and custom band after a 15% ETH fall; the borrower repays dust in front; the pool is pushed either way around it; an 80% fall | Paid at least the debt and at most the bonus; not stopped by the dust repay; after the 80% fall the account is emptied, the deficit is reported to the Hub and the NFT is not locked |
| The loop, end to end | `LoopHook.fork.t.sol`, new test on the canonical PoolManager and Universal Router | Debt, health factor and collateral are what Aave holds; equity never rises; the loss is the swap's cost; nothing stays on the path |

No further Certora run was made. The LPOracle rules that timed out locally still need a long run on a larger machine.

### On Aave's own Core Hub and Main Spoke

`test/fork/LiveAave.fork.t.sol` runs the same 15 tests with nothing of Aave deployed. Aave V4 is live on Ethereum at
the pinned block; the addresses are the ones in Aave's address book (`AaveV4Ethereum`), each read on the fork:

| Contract | Address |
|---|---|
| Core Hub | `0xCca852Bc40e560adC3b1Cc58CA5b55638ce826c9` |
| Main Spoke | `0x94e7A5dCbE816e498b89aB752661904E2F56c485` |
| Main Spoke oracle | `0x99B2B6CEa9C3D2fd8F4d90f86741C44B212a6127` |
| AccessManager | `0x08aE3BE30958cDd1847ec58fFfd4C451a87fDF01` |
| Hub configurator | `0x1F0753480bB03EaA00863224602267B7E0525C3d` |
| Spoke configurator | `0x9BFFf48BFb5A7AE70c348d4d4cb97E8DEFa5389a` |
| Treasury Spoke | `0xB9B0b8616f6Bf6841972a52058132BE08d723155` |
| Core Hub rate strategy | `0xAD88791B0F81D1FA242f637eB05bee0cbc53fe2f` |
| Governance executor (AccessManager admin) | `0x5300A1a15135EA4dc7aD5a167152C01EFc9b192A` |

Avana's contracts are deployed on the fork. The Main Spoke is both the Spoke that takes the LP reserves and the
LPOracle's reference Spoke; the debt is the Main Spoke's own USDC reserve, drawn from the Core Hub's own liquidity; the
token prices are the sources Aave listed USDC and WETH with. Aave's executor makes the four calls of step 10
(`addAssetWithDecimals`, `addSpoke`, `addReserve`, `updatePositionManager`) on Aave's own configurators, and
`RiskModule.activateMarket` accepts the result.

| Pool | Result |
|---|---|
| Uniswap v3 USDC/WETH 0.05% (`LiveAaveActions.fork.t.sol`) | 15 of 15 |
| Uniswap v4 ETH/USDC 0.05%, no hook | 15 of 15 |
| Uniswap v2 USDC/WETH | 15 of 15 |
| Uniswap v4 ETH/USDC of Avana's LoopHook (new hook and pool on the canonical PoolManager, opened at Aave's price) | 15 of 15 |

No finding. Two things the run showed, both expected behaviour:

- An LP reserve must carry the higher max liquidation bonus of its two tokens on the reference Spoke, or
  `activateMarket` refuses it (`liquidationBonus`). Step 09 already reads that value from Aave; a hand-written AIP
  must copy it.
- The Core Hub's debt index has moved, so Aave rounds a new debt up: a wallet owes one or two units over what it drew.
  A full repayment needs an allowance of the debt, not of the amount drawn.

#### Every wallet action

`test/fork/LiveAaveActions.fork.t.sol`, on the same Hub and Spoke. The Uniswap v3 suite of 15 runs here too.

| Action | Where | Result |
|---|---|---|
| Pledge | v3 USDC/WETH | credit supplied to the Main Spoke |
| Add liquidity | same position | new credit supplied |
| Borrow | Main Spoke's USDC | paid from the Core Hub |
| Repay | part, then all | debt down by the amount; zero after `max` |
| Collect fees | after real swaps | paid to the owner, collateral unchanged |
| Withdraw part | a tenth of the liquidity | tokens out, supply follows the credit |
| Repay with collateral | `FlashloanRepay`, Aave V3 flash loan of 2,000 USDC | debt down, health factor not lower, helper keeps nothing |
| Liquidation | ETH source -15% | debt repaid through the LiquidationModule |
| Sync supply | after the liquidation | supply within the credit |
| Withdraw all | after full repay | NFT back to the owner |
| Loop | LoopHook USDC/WETH pool, Universal Router | 20,000 USDC drawn, liquidity added to the same NFT |
| Deleverage | same NFT, Aave V3 flash loan of 5,000 USDC | debt down, health factor up |
| Close | same NFT | no debt, NFT back, nothing left on the executor, hook or adapter |

#### The deploy scripts

`test/fork/DeployLiveAave.fork.t.sol` runs the scripts as they run for Ethereum (chain 1, release tag checked, nothing
sent by the scripts) on a config that names every Aave address above and deploys nothing of Aave: `00-factories`,
`03-avana`, `09` setup, markets, vault-tokens and activate, `10-aave-markets-aip`, `11-fund-keepers`. The test sends
each written file's calldata as the account the file names: the governance Safe schedules, waits the 5 days the file
states and executes; Aave's executor sends the manager-admin operation and the seven calls of `aip-AvanaMarkets.json`.
The executor already holds the configurator roles these calls need, with no delay. A wallet then pledges a v3 WBTC/WETH
position, borrows USDC and is liquidated. 1 of 1; 35 transactions, 75.9M gas, of which `03-avana` is 54.9M.

Step 05 broadcasts as the scheduler, which a Safe cannot do; on mainnet the Safe sends the files' `executeCalldata`
itself, as the test does.

#### Every Hub and Spoke

`test/fork/LiveAaveMatrix.fork.t.sol`: one life (list through Aave's executor, pledge, value check, borrow, refused
over-borrow, repay and NFT back, crash, liquidation) per Spoke, on each Hub the Spoke borrows from. 18 of 18.

| Spoke | Hub of the debt | Pool (Uniswap v3) | LTV by the rule | Result |
|---|---|---|---|---|
| Main | Core | WBTC/WETH | 8400 | pass |
| Bluechip | Prime, Core | WBTC/WETH | 8450 | pass |
| Ethena Ecosystem | Plus, Core | USDe/USDT, USDe/USDC | 0 | pass at an explicit LTV |
| Forex | Core | EURC/USDC | 0 | pass at an explicit LTV |
| Gold | Core | XAUt/USDT | 0 | pass at an explicit LTV |
| Lombard BTC | Core | LBTC/WBTC | 0 | pass at an explicit LTV |
| USDG Pendle | Global Dollar, Core | USDC/USDT | 0 | pass at an explicit LTV |
| EtherFi | Core | weETH/WETH | 0 | pass at an explicit LTV |
| Lido | Core | wstETH/WETH | 0 | pass at an explicit LTV |
| USDG Maple | Global Dollar, Core | USDC/USDG | 0 | pass at an explicit LTV |
| Kelp | Core | rsETH/WETH | 0 | pledge and return pass; Aave has frozen the Spoke's reserves, so no borrow |
| Ethena Correlated, PAXG Gold, PAXG Paxos | Plus, Global Dollar | none | n/a | priced from the Main Spoke: refused (`liquidationConfig`) |

**Fixed: the LTV rule gave 0 on 12 of 14 Spokes.** Step 09 set a market's LTV to the lower of its two tokens'
collateral factors on the reference Spoke. Aave lists stablecoins, and the borrowed token of each single-purpose Spoke,
for borrowing only: collateral factor 0, so every pool holding such a token got LTV 0, which `RiskModule.listPool`
refuses (`InvalidLtv`), USDC/WETH on the Main Spoke included. Avana Labs' decision: a pool with one such token takes
the other token's collateral factor; a pool of two takes the market's `ltvBps` from the config, and step 09 stops
with the market's name when it is missing. `DeployLiveAave` now lists USDC/WETH on the Main Spoke at WETH's factor.
No contract changes.

Other things the run showed:

- Ethena Correlated, PAXG Gold and PAXG Paxos list no two tokens that share a Uniswap v3 pool, and a market there
  priced from another Spoke is refused because the two Spokes' liquidation configs differ. No market fits them today.
- Some reserves' draw caps are already full; a borrow there reverts in Aave whatever the collateral.
- USDG is listed twice on USDG Pendle and USDG Maple (once per Hub). Step 09 expects exactly one reserve per
  underlying on a Spoke and would stop on a USDG pool there.

Not covered: Aave's config engine and a governance vote (the executor's calls were sent directly). Uniswap v2 and v4
pools were tried on the Main Spoke only.

Fork tests on mainnet state: the usual test names (`alice`, `bob`, `carol`) are published keys that carry delegated
code on mainnet, which forwards any ETH they receive. The fixture clears the code on its accounts.

## Deployment in pieces

Mainnet deploys Avana's contracts only, onto Aave's Hubs and Spokes, a piece at a time. The scripts already act only on
what a config adds, so a piece is a config: the same file, longer each time.

| Question | Test | Result |
|---|---|---|
| One Spoke and one pool first, a second pool later | `DeployInPieces.integration.t.sol` | The second run deploys no core again, sends nothing for `00`, `03` and the listing setup, keeps the first pool's vault tokens and LPOracles, and `markets.json` holds both pieces. A third run with nothing new sends no transaction in any step |
| Nothing scheduled by the scripts, as on mainnet | `DeployWrittenOperations.integration.t.sol` | The Safe and the DAO sign the calldata of each written operation file; the markets are listed and activated |
| Does parsing the config cost time? | 1,000 `vm.parseJson*` reads of the 72 KB local config | 0.57 ms a read. Not changed |

## Scenarios tried, with the test that refuses each

| Question | Scenario | Result | Test |
|---|---|---|---|
| Valuation | Split a position or top up in steps to collect more credit than the whole | Refused: credit is superadditive in liquidity | `testFuzz_creditSuperadditiveInLiquidity` (new) |
| Valuation | Position worth less than its credit at some price | Refused at every price below, inside and above the band | `testFuzz_valueCoversCreditAtAnyPrice`, `testFuzz_creditTimesPriceWithinPositionValue` |
| Valuation | Move the pool price to raise collateral value | No effect: the oracle prices a unit from Aave's token prices and never reads the pool | `LPOracle.Attacks` suite |
| Liquidation | An unhealthy account that no call can liquidate | None in 4,096 handler calls | `invariant_unhealthyAccountsCanBeLiquidated` (new) |
| Liquidation | 16 equal positions emptied with a deficit do not fit one transaction | 4,176,185 gas against the 16,777,216 cap | `test_maxEqualPositions_emptyingLiquidationFitsTheTransactionGasCap` (new) |
| Liquidation | 15 dust positions hide the real collateral | 5,556,671 gas, real position unwound | `test_maxDustPositions_cannotBlockLiquidation` |
| Liquidation | Sandwich the pool around a liquidation | Takes no more, does not pay | `test_sandwichedLiquidation_takesNoMoreAndDoesNotPay` |
| Liquidation | Healthy account liquidated | Refused by Aave's own check | `liquidateGoesThroughAaveLiquidationCall` (Certora), handler `Healthy` path |
| Umbrella | Slashing config with a bad stake, oracle, fee or asset | Each refused with its own error | `UmbrellaConfigLogic.unit.t.sol` (new, 15 tests) |
| Oracle | Zero, negative, missing or dead Aave price; an old round; token decimals 6 to 18; an oracle that is not 8 decimals | Zero, negative, missing and dead are refused by Aave's own check; an old round still prices (staleness is Aave's to judge, by design); decimals fuzzed 6 to 18 | `LPOracle.Attacks` suite, `test_oldRoundStillPrices`, `testFuzz_creditTimesPriceWithinPositionValue` (existing; nothing new needed) |
| Callbacks | Call the LoopHook's callbacks directly, naming the PositionManager as sender, to fake the liquidity a top-up is checked against | Refused for every caller but the PoolManager; nothing recorded | `test_hookCallbacks_refuseDirectCallsAndRecordNothing` (new) |
| Callbacks | Re-enter the vault or adapter from a swap step, a subscriber notice, a hooked token or the AMM | Refused by the guards | `test_swapStepReentry_cannotReuseTheLoanOrThePosition`, `test_subscriber_cannotReenterThroughThePledgeTransfer`, `test_reentrancy_hookTokenCannotReenterDuringBurn`, `test_guard_refusesReentryFromTheAmm` (existing) |
| NFT receipt | Send a v4 position NFT straight to the vault | Safe transfer refused (no receiver hook); a plain transfer gets no record or credit and no call moves it or its liquidity. The NFT is stuck, at the sender's own cost | `test_unsolicitedNft_getsNoRecordAndCannotBeTakenOut` in `LPVault.UniswapV4` (new; the v3 one existed) |
| Roles | A holder of the governance or tighten role grants a role, moves a function to another role, changes a delay or guardian, closes a target | Each of 12 manager calls refused for the Safe, the steward and a no-delay holder: only the admin role (the DAO) administers | `test_roleHoldersCannotAdministerTheManager`, `test_everyRoleIsAdministeredAndGuardedByTheAdminRole` (new) |
| Roles | The tighten holder runs a governance setter; the Safe acts before its delay | Refused directly, through `execute` and through `schedule`; a scheduled call runs only at its time and the DAO can cancel it | `test_tightenHolderCannotRunAGovernanceSetter`, `test_delayedHolderCannotActBeforeItsDelay`, `test_scheduledCallCanBeCancelledByTheGuardianOnly` (new) |
| Initializers | Initialize the Umbrella implementation, the stake token implementation, or the proxy a second time; upgrade the proxy as a stranger | All refused; only the owner of the proxy's admin upgrades. `AvanaUmbrella` is the only upgradeable Avana contract | `AvanaUmbrella.Initialization.unit.t.sol` (new, 4 tests) |

## Where tokens can leave

| Path | Who can call | Gate |
|---|---|---|
| `LPVault.release`, `removeLiquidity`, `collectFees` | AaveAdapter only (`restricted`) | Adapter acts for the position's own wallet; Aave checks health on the supply trim |
| `LPVault.unwind` | LiquidationModule only (`restricted`) | Runs only after Aave's `liquidationCall` seized units; credit removed is at most the units seized unless Aave emptied the account |
| `LPVault.addLiquidity` refund | AaveAdapter only | Refund goes to the payer that was pulled from |
| `AaveAdapter.borrow` | The account's wallet (or the router for its caller) | Aave health check, `checkBorrow`, `checkCollateralConfig` |
| `AaveAdapter.repay` refund | Anyone | Refund of the unspent amount to the payer |
| `AaveAdapter.allowWithdraw` and the loop callbacks | Operator or executor named in transient storage for one call | Health factor may not fall; authorization hash binds executor, wallet, position, reserve and kind |
| `LiquidationModule.liquidate` payout | Anyone | Pays the unwound tokens to the receiver, Avana's share of the bonus to the fee recipient; module holds nothing after (`invariant_moduleKeepsNothing`) |
| `VaultToken` transfers | Proxy to Hub, Hub to proxy or LiquidationModule | Path rule; mint and burn `restricted` |
| Routers `_forward` | Caller | Sends the router's balance of the action's token to `msg.sender` only |
| `LoopExecutor` leftovers, `FlashloanRepay._sweep` | The wallet that opened the loop or repay | Sent to that wallet only |
| `AvanaUmbrellaLogic` slash proceeds | Permissionless `slash` and `settle` | Tokens go to the Hub for the deficit; any excess to the configured recipient |
| `UmbrellaStkManager.emergencyTokenTransferStk` | `RESCUE_GUARDIAN_ROLE` | Aave's stake-token rescue, limited to tokens above the staked assets |

## Long-running tests: what they cover and what was missing

| Suite | Gap | Action |
|---|---|---|
| `LiquidationModule.invariant` | Passed even if no liquidation ever landed; any revert of `liquidate` other than a backing revert was swallowed | Added `test_handlerLandsALiquidation` and `invariant_unhealthyAccountsCanBeLiquidated` |
| `certora/specs/LPVaultV3.spec` `creditWithinFloorCredit` | Assumes `creditSuperadditive`, one of the 14 `FloorCreditMath` rules with no recorded proof; no Foundry test covered it | Added `testFuzz_creditSuperadditiveInLiquidity`. The Certora rule is now proved (Certora section). |
| Certora, all specs | No rule mentioned the re-mint entitlement (`_settleRemintEntitlement`, `consumeRemintEntitlement`) | Wrote `certora/specs/LiquidationRemint.spec` and its conf (3 rules, proved on 17 December). The entitlement a liquidation creates and the market-wide sum stay with `invariant_entitlementsWithinUnsuppliedCredit`: the sum is private. |
| `LPVault.Credit.invariant` | The `accrueAndCollect` action never landed: its `vm.prank` was consumed by an argument read, so every fee collection reverted unauthorized and the campaign swallowed it | Fixed the handler; added `test_handlerLandsEveryAction`. The six invariants hold with fee collection landing. |
| `LoopHook.invariant` | Both actions swallow every revert; no reach test | Added `test_handlerLandsALoopAndAnUnwind` |
| `LiquidationModule.invariant` | Runs on a mock position manager and a mock Spoke; a pool price away from the oracle price was exercised by one integration test | Added `testFuzz_poolAwayFromOracle_payoutCoversTheSeizedUnits` (real v3 pool, pinned Aave V4, 1,000 ticks) and `test_partialLiquidationThenSync_restoresSupplyToCreditOnce` |
| `AvanaUmbrella` unit tests | `ZeroAmount` had no test at all; `NothingScheduled` was tested at one of its four sites | Added `test_offsetSchedules_refuseWhatWasNeverScheduledAndZeroAmounts`, `test_cancelledEscrowWithdrawalCannotBeExecuted` |
| Certora confs with no recorded proof | `VaultToken`, `Hub`, `AaveAdapterRouting`, `AaveAdapterAccounts`, `RiskModuleBands`, `LPOracle`, `LPOracleSummaries`, `LPOracleSummariesPrecise`; reruns of `LiquidationMath` and `LoopHook`; `PlatformFlow.loopCallbacksKeepSupplyBacked` at `loop_iter` 3 | Run on 17 December: the first five and `LiquidationMath` are proved; the three `LPOracle` confs, `LoopHook` and the `PlatformFlow` rule stay open (Certora section) |

## M-gate: the mutants that survived the slow mutation gate on main

Run 50040073610 left 8 mutants alive (9 lines: the pool id has two). Each was applied by hand, the test named was run
and failed, and the source file was restored. No mutant is reachable as a bug in the real code.

| Mutant | Why it survived | Killed by |
|---|---|---|
| `AaveAdapter`: `LOOP_AUTHORIZATION...tstore(bytes32(0))` removed (after `loop`, and after `deleverage`/`close`) | No test reused an authorization in the transaction that opened it. A check made from the test contract after the call returns passes with or without the clear, because separate top-level test calls do not share transient storage. | `test_authorization_cannotBeReusedLaterInTheSameTransaction`: a contract wallet batches the loop call and a second executor call back; repay, partial withdrawal, NFT release and borrow are each refused. Kills both sites. |
| `AaveAdapter`: `msg.data[msg.data.length - 20:]` to `msg.data[msg.data.length/20:]` | No unit test called through the router suffix. | `test_multicall_fromTheRouterActsForTheSuffixedWallet`. The `>= 24` length bound itself cannot be observed: every function that reads the caller takes at least one argument, so its calldata is 36 bytes or more. |
| `AaveConfigLogic.checkBacking`: `issued > credit` to `credit > issued` | The file's mutants run against `test/{unit,fuzz}/RiskModule*`, which never reached the check. | `RiskModule.Backing.unit.t.sol`: refused at 101 against 100, passes at equality and with credit above, and a fuzz over both. |
| `RiskModule.activateMarket`: `pm.fullRange = marketId` to `= 1` | Every test's full range market was market 1. | `test_activateMarket_fullRangeOfASecondPoolKeepsItsOwnRoute` (market 3). |
| `LiquidationModule._deficitUnits`: `value(...) + 2` to `value(...)**2` | With both pool tokens at $1 and 18 decimals `value(1, 1)` is 2, and `2 + 2 == 2 ** 2`: the mutant was equivalent on the fixture. | `LiquidationModule.DustMargin.unit.t.sol`, token0 at $3: the margin is exactly 6 and the units are the debt left plus it. |
| `UniswapV4Integration.registerHookedPool`: `poolId = keccak256(abi.encode(key))` removed, or `= 0` | No hooked-pool test matched the file's glob `test/{unit,fuzz,integration}/LPVault*`. | `test_registerHookedPool_storesTheKeyUnderItsHash` and the refusal tests, which expect the exact id. The hookless site was already killed. |
| `UniswapV4Integration.revokeHook`: `_approvedHooks[hook] = false` removed | Same: no test of a revocation in the glob. | `test_revokeHook_clearsTheApproval`, `test_registerHookedPool_refusesARevokedHook`. |
| `UniswapV4Integration._checkHook`: `&` to `**` on `FORBIDDEN_HOOK_FLAGS` | Same: no approval of a hook in the glob. | Any approval (the suite's `setUp`); `test_setHookApproval_refusesAHookWithoutCodeOrWithARemovalFlag` tries each of the six forbidden bits. |

The hooked-pool tests were renamed to `test/integration/LPVault.UniswapV4HookedPool.integration.t.sol` so the gate runs
them against `UniswapV4Integration`. Gambit itself was not rerun.

## Gambit, file by file

Mutants drawn with the gate's seed and operators (`.github/security/mutation-layers.json`), each copied over its file,
run against the file's tests in the `mutation` profile at 256 fuzz runs, and the file restored. Done on this PC one
mutant at a time, not with `script/security-gambit.sh`; the CI gate stays the measure.

| File | Tests | Mutants | Killed | Did not compile | Survived |
|---|---|---|---|---|---|
| `FloorCreditMath` | `test/{fuzz,invariant}/{FloorCreditMath,LPVault.Credit}.*` | 4 (all Gambit finds) | 4 | 0 | 0 |
| `LPOracle` | `test/{unit,fuzz}/LPOracle*` | 10 | 9 | 1 | 0 |
| `LiquidationMath` | `test/{unit,fuzz,invariant}/LiquidationModule*` | 20 | 20 | 0 | 0 |
| `AvanaUmbrellaLogic` | `test/umbrella/AvanaUmbrella*` | 20 | 20 | 0 | 0 |
| `LoopExecutor` | `test/{unit,integration}/Loop*` | 20 | 20 | 0 | 0 |
| `LoopHook` | `test/integration/LoopHook*` | 20 | 17 | 0 | 3, now killed |
| `LPVault` | `test/{unit,fuzz,integration,invariant}/LPVault*`, in two runs (the Slipstream suites apart) | 10 | 10 | 0 | 0 |

The three `LoopHook` survivors were all in `_validateReferenceSqrtPriceX96` (`1e6 - MAX_OPTIMAL_FEE_E6` to `/`, and
a `*` to `+` or `-` in each bound): the tests only tried a reference price of 0 and of v4's maximum.
`test_fee_stableReferencePriceBoundsAreExact` now sets the lowest accepted price and the last one, and is refused one
below and at the limit, with the bounds computed from the numbers. Each of the three mutants fails it. Not a bug in
the code: the function matches Uniswap's `StableFeeConfiguration`.

`LoopExecutor`, `LoopHook` and `AvanaUmbrellaLogic` were in no layer of `mutation-layers.json`; they are now layer
2.6, with the test globs above, so the CI gate mutates them. The Slipstream suites alone kill 5 of the 10 `LPVault`
mutants; the other suites kill all 10.

## Halmos, `LoopHookFee` on this PC

One check at a time in WSL, `--loop 8`, a ten-minute cap each (CI allows an hour). All 33 of its
checks pass, all but two in 83 to 145 seconds. The five checks of `FloorCreditMath.halmos` and
`LPVaultUnwind.halmos` pass too. `check_toFeeE6BoundedAndMonotone` did not finish in ten minutes and was split:

| Check | Result |
|---|---|
| `check_toFeeE6Bounded` | Pass, 93 s |
| `check_toFeeE6IsTheClampFromTwoPow40` | Pass, 83 s |
| `check_toFeeE6IsTheClampedCeilingBelowTwoPow40` | Pass, 297 s, with Bitwuzla (annotated on the check; Yices does not finish) |
| `check_toFeeE6MonotoneFromTheCeiling` | Pass, 313 s, with Bitwuzla (annotated; timed out three times with Yices) |

`test/fuzz/LoopHookFee.fuzz.t.sol` checks the same properties by fuzzing (5,000 runs each pass), in case a solver
budget in CI cuts a check short.

## Certora, local runs of 17 December

A locally built Prover in WSL, no key, one conf at a time, on a copy of this branch. No rule found a violation of the
code. Eight rule failures were spec gaps (below) and are fixed in the specs; three rules that did not finish were
rewritten as proven lemmas plus one linear step.

| Conf | Result | Time |
|---|---|---|
| `LiquidationRemint` (new) | Pass, 3 of 3 | 179 s |
| `FloorCreditMath` | Pass, 25 of 25, run in groups | 14 to 28 s a group after the rewrites |
| `LPVaultV3`, rule `creditWithinFloorCredit` | Pass on all 8 methods | 88 s |
| `VaultToken` | Pass, 7 of 7 | 37 s |
| `Hub` | Pass, 2 of 2 | 139 s |
| `AaveAdapterRouting` | Pass, 3 of 3 | 70 s |
| `AaveAdapterAccounts` | Pass, 6 of 6, after the spec fixes | 139 s |
| `RiskModuleBands` | Pass, all rules, after the spec fixes | 127 s |
| `LiquidationMath` (rerun) | Pass, 6 of 6 | 14 s |
| `LPOracle` | Timed out at a 7-minute cap; not proven here | 420 s |
| `LPOracleSummaries` | Timed out at a 6-minute cap; not proven here | 360 s |
| `LPOracleSummariesPrecise` | Stopped after 5 minutes with 0 of 4 rules done: WSL was close to out of memory | stopped |
| `LoopHook` (rerun), `PlatformFlow.loopCallbacksKeepSupplyBacked` at `loop_iter` 3 | Not run: the time allowed for Certora ended | |

The three `LPOracle` confs need a longer budget than this round allowed and more memory than WSL's 4 GB leaves
beside the Prover; the last recorded state of `LoopHook` is 18 of 18 before the code changes of 2 December.

`FloorCreditMath`. `token0SideSuperadditive` did not finish in 30 minutes (it divides by the symbolic `x * y`), and
`creditValueCoveredBelowPosition` and `creditValueCoveredAbovePosition` made no progress in 13 minutes. Each is now
lemmas over fresh variables (`floorSuperadditive`, `productDistributes`, `unit0Positive`, `bandValueBounds`, and the
existing product and division lemmas) applied to the rule's own terms as a `require`, with one linear assertion.
`creditSuperadditive`, which `LPVaultV3.creditWithinFloorCredit` assumes, is proved with both of its side rules.

`AaveAdapterAccounts`, triage of the failures. None is a violation of the code.

| Failure | Cause | Fix in the spec |
|---|---|---|
| `borrowOnlyFromOwnAccount`; `onlyPositionOwnerChangesPosition` on `addLiquidity`; `accountOnlyCreatedForCaller` on `pledge` and `allowWithdraw` | The rules took `msg.sender` as the wallet. A call from `ROUTER` acts for the wallet in its calldata suffix (`_msgSender`), by design. | The rules take a wallet calling directly, as `PlatformFlow.spec` does; the router path is tested in `AvanaBorrowRouter.unit.t.sol`. The router is never a withdrawal operator: it has no `onWithdrawAllowed`. |
| `onlyPositionOwnerChangesPosition` on `withdraw` | The `settleWithdrawal` call to the LiquidationModule (and the other re-mint calls) had no summary, so the Prover rewrote the position record in the middle of a full withdrawal. | The calls are summarized (they write only the module); the owner is read before the call. |
| Vacuous on `borrowForLoop`, `addForLoop`, `repayForLoop`, `withdrawForLoop` | They always revert in a new transaction: no loop is open. | Left out of the parametric rules; new rule `loopEntryPointsRevertOutsideALoop` proves that revert. |

`RiskModuleBands`, triage of the failures. None is a violation of the code; the spec predates re-listing.

| Failure | Cause | Fix in the spec |
|---|---|---|
| `listPoolCustomBandContainsListingPrice` | The rule priced the market at `_nextMarketId`; on a first listing `listPool` prices the Custom range market, one ID later. | The rule prices the Custom range market's ID. |
| `listPoolCustomBandNarrowerThanFullRange`, `listPoolFullRangeIsUsableTicks` | On a re-listing `listPool` returns the pool's existing Full range market, which the Prover starts with any band. | The rules cover a first listing; the existing market's band never changes (`listedBandNeverChanges`). |

## Gas

Measured with `forge test --gas-report` on `MarketLifecycle.AaveV4.integration.t.sol` (Uniswap v3 position, pinned Aave V4).

| Call | Min | Average | Max |
|---|---|---|---|
| `pledge` | 21,230 | 606,671 | 749,204 |
| `addLiquidity` | 510,680 | 520,037 | 529,395 |
| `borrow` | 73,053 | 276,942 | 348,374 |
| `repay` | 148,616 | 209,468 | 239,408 |
| `withdraw` | 264,351 | 403,567 | 614,524 |
| `collectFees` | 297,261 | 303,013 | 320,271 |
| `liquidate` | 283,489 | 567,335 | 1,093,046 |

A first pledge of 728,000 gas splits into: `LPVault.pledge` 247,570 (of which the position NFT transfer 97,065), Aave
`supply` 129,899, vault-token `mint` 52,624, `setUsingAsCollateral` 32,324, `addValidProxy` 31,725,
`setUserPositionManager` 29,935, `positionInfo` 27,890, vault-token `approve` 24,780, `routeOf` 22,546. Of a first
borrow's 348,374, Aave's own `borrow` is 250,702.

Through the router and on Uniswap v4 (execution gas read from traces, before the 21,000 base and calldata):

| Call | Gas |
|---|---|
| `AvanaBorrowRouter.pledge` (v3, NFT permit and fee in the call) | 793,142 |
| `AvanaBorrowRouter.borrow` | 407,299 |
| `AvanaBorrowRouter.repay` | 370,379 |
| `AvanaBorrowRouter.withdrawCollateral` (whole NFT) | 566,744 |
| `UniswapV4Integration.pledge` (vault step alone; v3 is 247,570) | 227,338 |
| `AaveAdapter.loop`, two routed steps on v4 | 1,961,093 |
| Cold partial unwind, v4 | 326,710 |

No single pledge reaches the 2.4M of the to-do list. A v4 pledge costs about the same as a v3 one. A pledge followed
by a two-step loop is about 2.75M, and a wallet's gas limit for a pledge sits well above the gas it uses; either would
explain the figure.

Possible savings, none applied:

| Change | Saves per call | On |
|---|---|---|
| One standing vault-token approval to the Spoke instead of an approve per supply | about 20,000 | pledge, top-up, sync |
| Read the position once at pledge (the adapter reads it to route, the vault reads it again for the credit) | about 15,000 | pledge |
| A narrow market view instead of the whole `Market` struct (18,762 per `getMarket`) | about 10,000 | pledge, borrow, withdraw |

Together under 8% of a pledge. Most of the cost is Aave V4 and the position manager.

## Coverage

Branch coverage per file: the CI report of `main`, then that report merged with coverage runs of the new tests. The
merged figure is not a full local run; CI is the measure.

| File | CI before | Merged | Minimum |
|---|---|---|---|
| `AaveAdapter.sol` | 90.91% | 43/44, one unreachable | 100 |
| `LPVault.sol` | 95.00% | 100% | 100 |
| `LiquidationModule.sol` | 88.73% | 70/71, one unreachable | 100 |
| `RiskModule.sol` | 96.23% | 100% | 100 |
| `UniswapV4Integration.sol` | 96.15% | 100% | 100 |
| `LoopExecutor.sol` | 77.61% | 100% | 100 |
| `LoopHook.sol` | 78.00% | 86% (43/50) | 86 |
| `AaveAdapterLogic.sol` | 54.55% | 100% | 100 (new) |
| `AvanaUmbrella.sol` | 42.59% | 24/54 recorded, 30 unrecorded | 100 (new) |
| `UmbrellaBase.sol` | 0% | 100% | 100 (new) |
| `UmbrellaConfigurationV4.sol` | 66.67% | 100% | 100 (new) |
| `UmbrellaStkManager.sol` | 7.14% | 100% | 100 (new) |
| `AvanaUmbrellaLogic.sol` | 51.43% | 100% | 100 (new) |
| `UmbrellaConfigLogic.sol` | 45.83% | 100% | 100 (new) |
| `UmbrellaStakeTokenLogic.sol` | 42.86% | 100% | 100 (new) |
| `UmbrellaMath.sol` | 100% | 100% | 100 (new) |

The gate run on the merged report passes: 36 files, 696 of 703 branches.

Unreachable, listed in the config with their reasons:

- `AaveAdapter.sol:473`, the `: 0` side of `_contextSuffixLength`. OpenZeppelin `Multicall` asks for the suffix length
  only when the caller is not `_msgSender()`, which is the router alone.
- `LiquidationModule.sol:599`, `_trySend` to the zero address. Its only caller passes the fee recipient, and with no
  recipient the fee is zero, so it returns one line earlier.

Unrecorded. `AvanaUmbrella.sol` and `LoopHook.sol` compile only with via-IR in the coverage profile: without it
`AvanaUmbrella.sol:468` fails with "stack too deep", and so does any harness that inherits the contract. In a via-IR
build forge does not record the branches of a single-condition `require(x, Error())` and records a compound one on
one side only. The gate has an `unrecorded` list for these: each entry names the line and the tests that run it, and
fails once a named test is gone or forge records the branch. `AvanaUmbrella.sol`, 30 branches, each line run by a test
on both sides:

| Line | Branches | Check |
|---|---|---|
| 77, 78 | 2 each | `setDeficitOffset`: `AssetCoverageNotSetup`, `SpokeNotCovered` |
| 85 | 1 | `OffsetExceedsEscrow` |
| 90 | 2 | `TooMuchDeficitOffsetReduction` |
| 108, 134, 146 | 2 each | `NothingScheduled` |
| 120 | 1 | `requestOffsetWithdrawal`: `ZeroAmount` |
| 147, 249 | 2 each | `NoticeNotElapsed` |
| 216 | 1 | `SpokeIsConfigured` |
| 234 | 2 | `fundDeficitOffset`: `ZeroAmount` |
| 248 | 2 | `NothingScheduled` |
| 267, 513 | 2 each | `ZeroDeficitToCover` |
| 277 | 2 | `CannotSlash` |
| 320 | 1 | `InvalidReservationWindow` |

`LoopHook.sol` keeps 7 branches at zero and needs no entry at 86%: 488 (both), 505, 516, 528 (both) and 555 are run
and asserted by `LoopHook.FeeDecay.integration.t.sol` and not recorded.
