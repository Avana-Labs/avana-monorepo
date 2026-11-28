# Review fixes

Run from `contracts/`: `forge test --match-contract "RiskModuleMarketsUnitTest|LiquidationModuleRegressionTest|LiquidationModuleUnitTest|LiquidationModuleFuzzTest|AaveAdapterUnitTest|FlashloanRepayUnitTest|LiquidationEconomicsAaveV4IntegrationTest|LPVaultUnitTest|LPVaultUniswapV4IntegrationTest" --fuzz-runs 32`

Run from `services/convex/`: `npx vitest run test/app/intents-sessions.test.ts`

Run from `services/indexer/`: `npx vitest run test/handlers.test.ts`

Run from `webapp/`: `npx vitest run app/lib/siwe app/api/siwe`

| Area | What was checked | Result |
| --- | --- | --- |
| H-1 dust sweep | Emptied custom-range liquidation keeps the excess; full-range deficit liquidation still clears dust | PASS (PoC 5, unit 24, fuzz 3, economics 12) |
| H-2 coverage | Both RiskModules see the sum of every Spoke the reserve allows (1,400,000) | PASS |
| Re-list | Second `listPool` reuses the Full range id and leaves the route on the old Custom market until `activateMarket` | PASS |
| Tick spacing | Spacing 60 on a spacing-10 pool reverts `InvalidTickSpacing` | PASS |
| Debt reserve | An offset layer and an unallowed Spoke are refused; removing the last Spoke lets a new reserve in | PASS |
| M-1 | A swap whose target is the debt token reverts `ForbiddenTarget` and leaves no approval | PASS |
| Fee | `setFee(0, address(0))` is accepted; a non-zero share to address(0) still reverts | PASS |
| SIWE nonce | Issued nonce consumes once; the replay returns `consumed: false` | PASS |
| Session JWT | A minted session carries a 32-byte hex `jti` | PASS |

## Gap fixes

Each test below was written first and failed on the old code for the reason in the "Expected" column.

| Gap | Test | Expected | Result |
| --- | --- | --- | --- |
| `syncSupply` cap | `test_syncSupply_mintsTheLiquidationGap`, `test_syncSupply_roundingGapMintsNothing` | Mints only the gap, and never past the market's `totalCredit` minus the vault token supply | PASS |
| `syncSupply` vs `receiveShares` | `test_syncSupply_doesNotRemintSharesALiquidatorHolds` | Shares a liquidator took are not minted again for the borrower (old code minted them twice) | PASS |
| `syncSupply` vs `receiveShares` | `test_syncSupply_refusedWhileReceiveSharesIsOn` | Reverts `ReceiveSharesEnabled` | PASS |
| Same-token pool | `test_listMarket_refusesAPoolWithOneTokenOnBothSides` | `listMarket` reverts `InvalidPool` | PASS |
| ETH/WETH V4 pool | `test_registerPool_refusesNativeEthAgainstWeth` | `registerPool` reverts `UnsupportedPool` | PASS |
| Swap targets | `test_swapCannotTargetAnyToken` | A swap call to any ERC-20 (here the collateral's token0) reverts `ForbiddenTarget` | PASS |
| Intermediate tokens | `test_intermediateTokenGoesBackToTheWallet` | A token0 → MID → USDC route that leaves 1e17 MID returns it to the wallet, not the helper | PASS |
| Route rollback | `test_activateMarket_olderCustomRangeDoesNotTakeTheRouteBack` | Activating an older Custom range market after a newer one keeps the route on the newer one | PASS |
| Indexer re-list | "leaves the Full range market as it was listed when the pool is listed again" | A second `PoolListed` updates only the new Custom range row | PASS (indexer 98 tests) |
| Convex sessions | "profiles, onboarding and support stop with the session too" | `profiles.getMine`, `getOnboardingGateState`, `submitSupportRequest` throw `SESSION_ENDED` after revoke | PASS |
| Shared read limits | "shared read limits" | With `live:*` full, an anonymous caller and a stranger get `rateLimited`; the signed-in owner gets through | PASS |
| Nonce backlog | "prune clears a backlog larger than one batch" | 501 expired nonces are all deleted (the batch reschedules itself) | PASS |
| Legacy session cookie | `app/api/siwe/token/__tests__/route.test.ts` | In production a session without `jti` gets 401 "session ended"; development still mints without `sid` | PASS (5 tests) |

Full runs: contracts 487 passed, 1 skipped (53 suites); liquidator 11 passed; Convex 688 passed, 12 skipped; webapp siwe 46 passed; Convex and webapp `tsc --noEmit` clean.

`RiskModule` deployed bytecode is 24,136 bytes (440 under the 24,576 limit, at its 200-run profile). The Certora harness is 24,306 (270 under). The `listPool` first-listing and re-listing branches share one path, which paid for the `activateMarket` route check.
