# LoopHook design record

Avana Labs' decisions on looping a pledged Uniswap v4 NFT on Aave V4: which pools may carry a hook, who may run a loop and how far it can reach, how a looped position is deleveraged and closed, and how Loop pools price swaps. The record gives the reasons, the lifecycle of a loop and an unwind, a worked example and Avana Labs' answer to each objection it considered.

## Thesis

One hook carries both of Uniswap Labs' audited dynamic-fee engines, StablePair for pegged pairs and VolatilePair for every other pair, chosen per pool, and on top of them makes every position in the pool Avana collateral that loops, deleverages and closes in one transaction; `quoteFee` returns the exact fee any swap will pay.

[`LoopHook`](../src/hooks/LoopHook.sol) is a Uniswap v4 hook, and [`LoopExecutor`](../src/hooks/LoopExecutor.sol), the contract the hook names as its executor, is the only path by which an LP's pledged v4 NFT borrows into itself. The LP signs one transaction, `AaveAdapter.loop`, and the executor runs up to eight quoted steps on the same NFT: borrow on the LP's Aave V4 account, swap the loan into the pool tokens through the Universal Router, add both tokens to the NFT and supply the new credit before the next draw. A loan in one of the pool's tokens swaps part of itself into the other token through the Loop pool; a loan in GHO, Avana's primary debt asset and no pool's token, swaps into both tokens along two quoted multi-hop routes. `AaveAdapter.deleverage` and `AaveAdapter.close` run the reverse in one transaction: an Aave V3 flash loan repays first, part of the NFT is removed and swapped back into the debt asset, and the loan is paid back from the proceeds. Every check of the quote is enforced on chain, and a failed check reverts the whole transaction.

The hook admits liquidity only inside an active Avana market of the exact pool, records the liquidity the PositionManager adds to each NFT for the executor's checks, and prices every swap with Uniswap Labs' dynamic fee for the pool's mode: StablePair for a pegged pair, VolatilePair for any other. Every Loop pool is created by Avana with a dynamic fee and LoopHook.

## Decisions and reasons

1. **The wallet calls the adapter, never the hook or the executor.** The adapter checks that the caller's account holds the position, that the position is in the quote's market, that a loop's market is active, and that the pool's hook is the quote's hook and on the LPVault's approved list. It reads the executor that hook names (`ILoopHook.EXECUTOR`, immutable), checks that the executor was built for this adapter and this hook, stores one transient authorization, the hash of that executor, the wallet, the position, the debt reserve and the kind of call, and calls the executor. The executor's `loop` and `unwind` accept only the adapter. The adapter's `borrowForLoop`, `addForLoop`, `repayForLoop` and `withdrawForLoop` accept only the executor named in that authorization, for that position and reserve. The adapter's reentrancy lock holds for the whole call and the authorization is cleared before it returns, so nothing outside the wallet's own call can draw on its account.
2. **The kind of call bounds what the executor may ask.** A loop may borrow, add and repay; a deleverage may remove part of the NFT and repay; a close may also release the NFT. The adapter enforces each kind: an executor that asks a loop for a withdrawal, an unwind for a loan, or a deleverage for the release is refused (`NoLoopAuthorization`). An approved hook's executor therefore cannot turn a loop into a withdrawal of the LP's collateral, nor a deleverage into a close.
3. **Governance keeps a list of approved hooks.** The Uniswap v4 LPVault registers a hooked pool only for a hook on its list (`setHookApproval`, the governance role), and only if the hook's address flags allow no remove-liquidity callback and no returned delta. A hook can then never block a withdrawal, a release or a liquidation's unwind of a pledged NFT, and never move tokens out of a swap or an add. `LoopHook` is the first entry; a later hook joins through the same governance call and the same flag rules. Removing a hook stops new registrations and every loop, deleverage and close through it, and leaves pledged positions with their withdraw, repay and liquidation paths. Approval is a governance call; removal is also open to the risk steward at once through the revoke-only `revokeHook` (the tighten role), as the RiskModule's other risk-reducing calls are.
4. **Each step is measured, not trusted.** The executor measures every token by its balance before and after: the loan must equal the amount asked, the swap must spend exactly its input, return at least its minimum and leave the pool's price inside the quote's limit, and the liquidity the adapter reports must equal the change in what the hook's `afterAddLiquidity` saw the canonical PositionManager add to that pool and that NFT in this transaction (`observedLiquidity`, transient). What the pool does not take is repaid at once and what the repayment cannot use is sent to the wallet, so the executor holds nothing between steps and grants no allowance that outlives the call.
5. **A step may swap all, part or none of its loan.** A step without a swap tops up an NFT above the price in the debt token alone; a step that swaps its whole loan tops up an NFT below the price in the other token alone. A swap carries a minimum output and a price limit; a step without one carries neither, so a quote cannot leave a minimum on a swap that does not run. A routed step (decision 14) spends its whole loan across its two legs, and a leg may carry all of it, so an NFT outside the price still tops up in its one token.
6. **The debt reserve is the market Spoke's own.** The reserve must be registered on the RiskModule for the market's Spoke and on the same Hub as the Spoke, so a loop draws only on the liquidity the market was listed against. A loop's reserve must also be one of the two pool tokens (the single-pool path) or a routed debt asset governance has approved on the hook (decision 16). A deleverage or close accepts any reserve on that Hub: it only lowers risk, and an LP must always be able to unwind debt it already holds.
7. **The unwind repays before it withdraws.** A deleverage or close flash-borrows the debt token from the Aave V3 Pool and repays the account with it first, so the debt has already fallen when collateral leaves and Aave checks the withdrawal against the lower debt. A position at a health factor of 1.04 can be closed in one transaction, which no order of withdrawals and repayments can do (see the worked example). The flash loan's callback accepts only the Pool, only for a loan this hook opened, and only with the data it bound to that loan by hash in transient storage.
8. **A close returns the NFT, not its tokens.** A close repays the quote's amount of the reserve's debt (all of it for an account's only NFT), removes only the liquidity the quote needs to pay the loan back, and releases the NFT with its remaining liquidity and held fees to the wallet. It repays no more than the quote: when the account has other NFTs, they keep backing the rest of the debt, the closed NFT's proceeds are not spent on it, and Aave checks the release against that remaining debt. A deleverage keeps the NFT and so may not remove all of its liquidity; that is a close. The LP keeps the position and decides separately whether to exit it.
9. **Loop pools price swaps with Uniswap Labs' audited fees, not Avana's.** The fee functions are Uniswap Labs' StablePairHook and VolatilePairHook ([v4-hooks-public](https://github.com/Uniswap/v4-hooks-public) at `d75a8bf`, MIT licence, audited by OpenZeppelin), vendored as a pinned dependency. LoopHook imports their fee libraries (`StableFeeCalculation`, `VolatileFeeCalculation`, `RelativeMoveLibrary`) unchanged and carries over their per-pool configuration checks, state resets, `beforeSwap` logic and events (`FeeConfigUpdated`, `FeeStateUpdated`) line for line, crediting them in the source. Their behaviour is kept exactly: StablePair prices every swap of a block from the price cached at the block's first swap, because OpenZeppelin found that pricing each swap from the price before it lets a split corrective trade pay less; VolatilePair works from the block's opening price and applies its temporary fee only within `MAX_TEMP_FEE_BLOCK_GAP` blocks of the previous open (1 on Ethereum). Pricing swaps is not where Avana adds value, and a fee model already in production and audited is safer than a new one.
10. **Each pool has one mode, chosen by its pair.** A pegged pair (USDC/USDT) uses StablePair: inside an optimal range around the reference price every swapper gets the same pre-impact price at the range's edge; outside it, a trade away from the reference pays nothing and a trade toward it pays a fee that starts at the far boundary and decays per block toward a target. Any other pair (WETH/USDC, wstETH/WETH, WBTC/USDC) uses VolatilePair: a resting spread split between the two sides, leaning each block by the previous block's move, a temporary fee for the next block's backrun, and in-block fees that rise for a continuation and capture part of a backrun. Governance sets the mode and its parameters per pool (`setStableFeeConfig`, `setVolatileFeeConfig`, the governance role), validated exactly as Uniswap's configuration contracts do and with their errors; a new configuration resets the pool's fee state as theirs does. The defaults are Uniswap Labs' own Ethereum parameters: USDC/USDT for StablePair (k 0.7, optimal fee 0.07 bp, target multiplier 100) and ETH/USDC for VolatilePair (8 bp resting spread).
11. **The quote is the charged fee.** `quoteFee(pool, zeroForOne)` runs the same computation `beforeSwap` applies, at the current block and price (Uniswap's `getFee` for one direction), so the app shows exactly the LP fee the loop's own swap pays through the router, in either mode. It is the LP fee only: a Uniswap v4 protocol fee, when the PoolManager charges one, comes on top of it. The hook takes no share of any fee. Every Loop pool has a dynamic fee: both setters and the LPVault refuse a fixed-fee key, and the LPVault registers a pool only once its hook quotes a fee for it, so a listed pool always swaps.
12. **Hook and executor are two contracts.** The hook keeps what must sit at the hook address: the callbacks, the band check, the fees and `quoteFee`. The loop and unwind run in the executor, which the hook names immutably and which names the hook back; the adapter authorizes the executor only through an approved hook. Together they would not fit EIP-170 with Avana's size margin, and splitting them weakens no check: the executor reads the hook's transient record of the PositionManager's adds instead of setting an expectation in it.
13. **One deploy step, as every other contract.** `04_DeployLoopHook` deploys the executor and then the hook in 03's CREATE3 namespace, the hook at a mined salt whose address carries exactly its three flags, initializes one Loop pool per Borrow pair at its tokens' prices, has the DAO map the new setters to the governance role and `revokeHook` to the tighten role, and schedules the governance operation that approves the hook, approves each routed debt asset (`loopHook.routedDebtAssets`, GHO), sets each pool's fee mode and registers every pool. The DAO maps `setRoutedDebtAssetApproval` to the governance role and the revoke-only `revokeRoutedDebtAsset` to the tighten role, as it does the LPVault's hook calls. Anyone may initialize a pool key first, so the step stops when a pool not yet registered is not within 0.1% of its configured square-root price. The pools are then listed and activated by `09_ListMarkets` like any pool.

14. **Loop markets come in three categories, and the debt asset picks the path.** Stable Loops (a stable pair, USDC/USDT) and Blue-chip Loops (ETH or BTC against a dollar stablecoin: WETH/USDC, WETH/USDT, WBTC/USDC) borrow GHO, Avana's primary debt asset and the asset the ARFC asks the Aave DAO to extend credit lines in. Smart Loops are a correlated pair whose debt is one of its own tokens (USDC/USDT with USDC or USDT debt, cbBTC/WBTC with WBTC debt): the debt keeps the collateral's price, and each step swaps part of the loan through the Loop pool alone. A Smart Loop Spoke may also lend GHO, and a Smart Loop that borrows it takes the routed path below, as Stable and Blue-chip Loops do. GHO is no pool's token, so a GHO step is routed: it borrows GHO and swaps it into token0 and token1 by two quoted exact-input legs through the Universal Router's v4 multi-hop swap (`SWAP_EXACT_IN`), then adds both to the same NFT. Each leg carries its own minimum output, so neither token can be short-changed to pay for the other. The single-pool swap runs through the same call as a one-hop path through the Loop pool, so both paths share one swap and one set of checks.
15. **Routes are validated before any swap.** A routed step or unwind carries exactly two legs (token0's, then token1's); a single-pool one carries none. A leg's path starts at its input, which the executor sets itself (the debt asset in a loop, the leg's pool token in an unwind), and must end at its output; it takes one to three hops (`MAX_HOPS`). Each hop runs through a hookless pool or a Loop pool of this hook, with no hook data: a hop through a Loop pool pays that pool's LoopHook fee, a hop through any other pool its own fixed fee, and no third-party hook can act inside an LP's loop. A loop's two legs spend exactly the step's loan. Each leg carries a limit on the Loop pool's price, checked after the leg in the direction it moves that pool (up when it buys token0 or sells token1, down otherwise) whether or not its path crosses the Loop pool, so a leg through the Loop pool cannot push it past the quote, and a Loop pool someone moved before the transaction stops every leg whose limit it breaks. The exact-input, balance-delta and allowance rules of decision 4 apply to every leg.
16. **Governance approves routed debt assets.** The hook keeps the list (`setRoutedDebtAssetApproval`, the governance role; `revokeRoutedDebtAsset`, the tighten role, at once for the risk steward), and the executor reads it. GHO is the first entry. Any listed reserve could have been allowed instead, but a routed loop turns a debt asset into collateral through swaps outside the Loop pool, so the asset must have deep, reliable routes into the pools' tokens; that is a governance judgment per asset, as listing a pool is. A revocation stops new routed loops at once and never blocks a deleverage or close.
17. **A routed unwind swaps both tokens back.** A deleverage or close of GHO debt flash-borrows GHO, repays first, removes the quoted liquidity and swaps all of each token removed back to GHO along its leg, against that leg's minimum and Loop-pool limit, then pays the loan back from the proceeds. A leg without a minimum keeps its token and sends it to the wallet. `LoopExecuted` and `UnwindExecuted` carry the routed amounts per leg (`routedIn`, `routedOut`) and the pool tokens sent to the wallet (`routedRefunded`).

## Lifecycle

### Loop

```mermaid
sequenceDiagram
  autonumber
  actor W as Wallet
  participant A as AaveAdapter
  participant E as LoopExecutor
  participant H as LoopHook
  participant U as Universal Router
  participant P as PoolManager
  participant V as LPVault
  W->>A: loop(positionKey, hook, market, reserve, steps, limits)
  A->>A: owner, market, active, approved hook; transient authorization
  A->>E: loop(wallet, …) (the executor the approved hook names)
  loop each step (at most 8)
    E->>A: borrowForLoop → Aave borrow on the account
    E->>U: V4_SWAP exact input (Permit2, exact allowance)
    U->>P: swap → H: beforeSwap prices the fee (StablePair or VolatilePair)
    E->>A: addForLoop → V->>P: add to the same NFT
    P->>H: afterAddLiquidity records the liquidity; E checks it
    A->>A: supply the new credit
    E->>A: repayForLoop (unused debt token); refund the rest
  end
  E->>E: final liquidity, debt and health factor against the limits
  E-->>W: LoopExecuted(totals)
```

`LoopExecuted`, emitted by the executor, carries what the loop did: borrowed, swapped in and out, repaid, refunded in each token, liquidity added, final debt and health factor, and for a routed loop the GHO each leg swapped, each token it returned and each token refunded. The app reads the NFT's liquidity change and the account's debt and health factor from it.

A routed (GHO) step replaces the one swap with two legs: GHO into token0 along its path, then GHO into token1 along its path, each through the Universal Router with Permit2 and an exact allowance, each checked against its minimum and the Loop pool's price limit, before the add.

### Deleverage and close

1. The adapter checks owner, market and approved hook, and opens a deleverage or close authorization for the hook's executor. The market need not be active: an unwind only lowers risk.
2. The executor flash-borrows the debt token (the quote's amount capped at the debt; `type(uint256).max` for all of it) and repays the account through `repayForLoop`. A deleverage must leave liquidity in the NFT.
3. It removes the quoted liquidity through `withdrawForLoop`. The account's supply falls to its remaining credit, and Aave refuses the withdrawal below a health factor of one.
4. If the quote asks, it swaps all of the other token removed into the debt token through the router, against the quote's minimum and price limit; otherwise that token goes to the wallet. For GHO debt each leg that carries a minimum swaps all of its token removed back to GHO along its path; a token whose leg carries none goes to the wallet.
5. It pays the loan and its premium back from the unwind's own proceeds. A deleverage repays more debt with what is left while any remains; a close does not. The rest goes to the wallet.
6. A close releases the NFT to the wallet; Aave refuses the release if the account's other collateral does not cover the remaining debt. The executor then checks the final debt and the health factor against the quote and emits `UnwindExecuted`.

## Worked example

An LP holds a full-range USDC/USDT NFT of 1,000 liquidity, worth $2,000 of collateral at an 80% collateral factor, so it can borrow $1,600.

| Path | Transactions | Result | If the second top-up fails |
|---|---|---|---|
| Borrow, swap and add by hand, twice | 8 (borrow, approve, swap, add per round) | About $1,950 debt and about 1,950 liquidity, at prices that moved between rounds | The first round's debt and liquidity stay; the LP holds a half-built position |
| `AaveAdapter.loop` with two steps (1,400 then 600 USDC) | 1 | About $1,950 debt, about 1,950 liquidity, health factor at least 1.1, checked against the quote | Every borrow, swap and add reverts |

The second draw fits only because the first step's credit is supplied before it (`test_loop_topsUpSameNftEmitsTotalsAndLeavesNothingBehind`, `test/integration/LoopHook.integration.t.sol`).

Unwinding a position near liquidation shows why the unwind repays first. Take $2,200 of collateral at a 95% liquidation threshold against $2,000 of debt, a health factor of 1.045.

| Unwind design | What one round can free | Rounds to repay all |
|---|---|---|
| Withdraw, swap, repay, repeated | At most $95 of collateral the first round, before Aave refuses the withdrawal | 15, above the 8-step cap, and more after swap costs |
| Flash loan repays, then withdraw and swap (LoopHook) | The whole debt | 1 |

`test_close_repaysAllAndReturnsTheNft` closes a looped NFT in one transaction and returns it to the wallet with its remaining liquidity.

### What a $10,000 loop earns

The same $10,000 LP position, held as it is or looped once with Avana, at Ethereum rates of 1 December 2026:

| Loop | LP position → debt | Same LP, not looped | Looped with Avana | Extra per year | Earnings |
|---|---|---|---|---|---|
| **Stable** | USDC/USDT → GHO | $840 a year (8.4%) | **$2,230 a year (22.3%)** | **+$1,390** | **2.7x** |
| **Blue-chip** | ETH/USDT → GHO | $3,480 a year (34.8%) | **$9,380 a year (93.8%)** | **+$5,900** | **2.7x** |
| **Blue-chip** | WBTC/USDC → GHO | $2,510 a year (25.1%) | **$6,470 a year (64.7%)** | **+$3,960** | **2.6x** |
| **Smart** | USDC/USDT → USDC | $840 a year (8.4%) | **$2,270 a year (22.7%)** | **+$1,430** | **2.7x** |
| **Smart** | cbBTC/WBTC → WBTC | $660 a year (6.6%) | **$3,510 a year (35.1%)** | **+$2,850** | **5.3x** |

How the figures are built. Debt is priced at the Aave V4 Core Hub, because the ARFC keeps Avana's GHO base rate at or above Core's: GHO 5.31%, USDC 5.22%, WBTC 0.27%. Pool fees are each pool's 30-day fee APR (DefiLlama), and the stable and correlated bands earn twice their pool's average, the share an Avana band near the price holds against the pool's spread-out liquidity. Net APR = fee APR × leverage − borrow APR × (leverage − 1), on the LP's own $10,000.

| Loop | Collateral | Debt | Collateral factor | Leverage (health factor) | Position / debt | Fee APR | Net APR |
|---|---|---|---|---|---|---|---|
| Stable | USDC/USDT dynamic-fee pool, Avana band | GHO 5.31% | 90% | 5.5x (1.10) | $55,000 / $45,000 GHO | 8.4% | 22.3% |
| Blue-chip | ETH/USDT 0.3% | GHO 5.31% | 80% | 3x (1.20) | $30,000 / $20,000 GHO | 34.8% | 93.8% |
| Blue-chip | WBTC/USDC 0.3% | GHO 5.31% | 80% | 3x (1.20) | $30,000 / $20,000 GHO | 25.1% | 64.7% |
| Smart | USDC/USDT dynamic-fee pool, Avana band | USDC 5.22% | 90% | 5.5x (1.10) | $55,000 / $45,000 USDC | 8.4% | 22.7% |
| Smart | cbBTC/WBTC 0.01%, Avana band | WBTC 0.27% | 90% | 5.5x (1.10) | $55,000 / $45,000 of WBTC | 6.6% | 35.1% |

Each loop is one transaction of up to eight steps. The one-time swap cost is the loop's own swaps on the borrowed amount: about $25 for a Stable Loop (GHO into USDC, then half into USDT), about $40 for a Blue-chip Loop (GHO into USDT or USDC, then half into ETH or WBTC) and about $2 for a Smart Loop (half of the loan within the same pool). A month of the Stable Loop's extra earnings over the same LP not looped ($116) repays it more than four times.

What each loop trades for the yield:

- **Stable and Smart USDC/USDT.** The fee APR must stay above the borrow APR divided by (leverage − 1) / leverage: at 5.5x the loop earns while the band's fee APR is above 4.34% against GHO (4.27% against USDC). Outside its band the NFT earns nothing while interest accrues, so the band sits where the pair trades.
- **Blue-chip.** At a health factor of 1.2 the position can lose 16.7% of its value before liquidation, about a 31% move in ETH or BTC for a full-range position; impermanent loss on the levered position is part of the trade.
- **Smart cbBTC/WBTC.** Debt and collateral are the same asset, so price moves cancel; the risk left is a depeg between cbBTC and WBTC of about 9%.

## Objections considered

- **"A hook on a collateral pool can trap the collateral."** Only hooks on the approved list can carry a registered pool, and the list refuses any hook whose flags allow a remove-liquidity callback or a returned delta. Withdrawals, releases and liquidation unwinds never call the hook.
- **"The executor could borrow against an LP's account at any time."** It can borrow only inside the wallet's own `loop`, for that wallet, position and reserve, and the authorization dies with the call. Outside it every adapter entry point of the hook reverts.
- **"A loop leaves the LP closer to liquidation."** That is the product, bounded by the LP's own quote: the final health factor, final debt and liquidity added are checked on chain against the limits the LP signed, and the app shows them before signing.
- **"The unwind depends on Aave V3."** Only for the flash loan, on the chain's Aave V3 Pool that already lends to FlashloanRepay and the liquidators. Without it, the LP can still repay and withdraw through the adapter directly.
- **"A swap inside the loop can be sandwiched."** Each swap carries the quote's minimum output and a price limit checked against the pool's price after the swap, and the quote expires at its deadline. A sandwich that moves the price beyond either reverts the loop.
- **"Pricing every swap of a block from its first price is stale."** Within a block it is, by design: OpenZeppelin's audit of StablePair found that pricing each swap from the price before it lets a trader split a corrective trade and pay less. The next block reads the pool afresh, and VolatilePair's in-block fees use the displacement from the block's open.
- **"A routed leg can be sandwiched in a pool outside Avana's control."** Each leg carries its own minimum output and a limit on the Loop pool's price, and the quote expires at its deadline; a manipulated route reverts the loop. Hops through third-party hooks are refused, so only hookless pools and Loop pools take part.
- **"GHO debt needs a GHO flash loan."** The unwind flash-borrows the debt asset from the chain's Aave V3 Pool. Without it, the LP can still repay GHO and withdraw through the adapter directly, as for any debt.
- **"Copying fee code drifts from its source."** The fee libraries are imported unchanged from the pinned Uniswap Labs release; only the per-pool storage and configuration checks are carried over, line for line and credited, and the tests check the hook's fees against the libraries directly.
- **"A Loop pool without a fee mode would freeze."** It cannot be registered without one, and a mode can be replaced but never removed.
