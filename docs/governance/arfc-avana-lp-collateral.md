# [ARFC] Onboard AMM LP Positions as Collateral on Aave V4 via Avana

Governance, New Market
Author: @avana
Created: 2026-11-04 · Updated: 2026-11-30

## At a glance

| | |
|---|---|
| What Avana is | Contracts that let liquidity providers borrow stablecoins such as GHO against AMM positions without removing their liquidity from the pool. Avana holds the position and issues a transfer-restricted vault token for its floor credit, which is the collateral on a standard, unmodified Aave V4 Spoke owned by the Aave DAO. |
| Deployment | Ethereum (Uniswap v2, v3 and v4) and Base (Aero Slipstream), with one Avana Hub on each chain. Each Hub has one Lend Spoke and the CDP Spokes on its chain, grouped by AMM and Spoke kind (Stable, Correlated and Volatile). Launch starts with one CDP Spoke and a few starter markets; further Spokes follow by governance. The pools are named in the deployment ARFC. |
| Markets | Two per pool, listed in one DAO call: Full range, and Custom range, a fixed band around the listing price (Stable ±1%, Correlated ±5%, Volatile 0.345x–2.898x). |
| Pricing | Each token at Aave V4's own price, `AaveOracle.getReservePrice` on the CDP Spoke's reference Spoke (a live Aave V4 Spoke that already lists both tokens), read live. Avana adds no price source, staleness check or sequencer check of its own, as in Aave V4. |
| Lending | Public from day one, beside the Aave DAO's bootstrap supply. Lenders earn the Hub supply rate, set by Aave V4's standard utilization curve. |
| Borrowing | At launch, users can pledge eligible LP collateral and borrow the stable debt assets Aave approves, within Aave's draw caps, borrower health requirements and available Hub liquidity. Avana imposes no backstop funding requirement on borrowing. |
| Collateral factor | A DAO parameter. Avana proposes the lower of the two tokens' collateral factors on the reference Spoke; when Aave lists one token for borrowing only (collateral factor 0), the other token's; when it lists both so, a factor set per pool; or the E-Mode-style Spoke's factor for correlated pairs. |
| Liquidation | Aave's standard `liquidationCall` with Aave V4's dynamic bonus, settings copied from the reference Spoke. Only the seized share of the position is unwound, and the liquidator is paid in the two pool tokens. Avana swaps nothing. |
| Fee split | Avana Labs earns the frontend fee, 10 bps by default on eligible actions with a 25 bps ceiling without a new ARFC. For enabled coverage, the full 20% share of the liquidation bonus goes to the Avana Deficits Offset. Avana Labs takes no share of borrower interest. |
| Loss coverage | Borrowing starts without a funding or Umbrella requirement. Governance can enable protection later for selected borrowing Spokes and Hub debt assets. The Avana Deficits Offset, escrowed in the Umbrella and built up from liquidation fees, takes the first loss; Avana Umbrella stakers can be slashed for eligible deficits above it. Both are settled in the liquidation that records the deficit. |
| Governance | The Aave DAO owns and configures every Avana Hub and Spoke. Aave governance and its authorized stewards control lending exposure, including draw caps. Avana's own settings change through a per-chain AccessManager with execution delays: 4 to 5 days for governance changes and 12 hours for risk-tightening changes. The Aave DAO executor is the guardian of every role and can cancel any scheduled change. The Hub and Spokes are Aave V4's standard contracts, upgradeable by the Aave DAO like its own. Avana's contracts are immutable and have no pause of their own: a new version is a new deployment that governance lists. Avana Umbrella follows Aave's Umbrella and sits behind governance-owned proxies. |
| Status | The local implementation allows borrowing without a backstop and includes Avana's Umbrella, built on Aave V4's, configurable liquidation-fee routing and staking for GHO, USDC and USDT. Production coverage, funding amounts, rewards and governance permissions still need a separate proposal. The external audit and bug bounty are pending. A public testnet runs on Ethereum Sepolia, deployed on December 3, 2026. |

## What this ARFC asks

1. Support for a technical and risk assessment of Avana with Aave DAO service providers on Ethereum and Base: custody, valuation, liquidation, Aave V4 integration, governance roles, loss allocation and economic terms.
2. Support for Aave's risk service providers assessing which stable debt assets to list and how much exposure to approve. Aave governance sets the initial draw caps and delegates cap changes within its approved bounds.

If this ARFC passes, two follow-up ARFCs would ask the Aave DAO for the following.

**Deployment ARFC**, per chain
- The Hub, the Lend Spoke and each CDP Spoke as standard Aave V4 contracts. Each CDP Spoke names a reference Spoke, the Aave V4 Spoke whose prices, collateral factors and liquidation settings its markets copy, and copies that Spoke's target health factor, health factor for the max bonus and bonus factor.
- On every vault-token reserve: draw cap 0, `receiveSharesEnabled = false`, `liquidationFee = 0`, the market's LPOracle as price source, the listed collateral factor, and as max liquidation bonus the higher of the two tokens' on the reference Spoke. `activateMarket` refuses a market until each of these holds (see Activation checks).
- The pools to list, two markets each, with any per-pool band width that differs from its Spoke kind's default.
- Users can borrow approved debt assets once the collateral and debt reserves are enabled and Hub liquidity is available. Listing, activation and borrowing are independent of backstop deployment and funding.
- `FLASH_BORROWER` on the Aave V3 Pool for Avana's operator flash liquidators, so their flash loans carry no premium.
- Avana's `AvanaActionRouter` as a position manager of each Lend Spoke (`updatePositionManager`), as the AaveAdapter is on each CDP Spoke, so a wallet that approves it can supply and withdraw in one transaction with the app fee. It acts only for the wallet that calls it.
- The holders of Avana's AccessManager roles on each chain.

**Funding ARFC**, per chain
- Which stable assets are listed and borrowable, and the initial draw caps and risk parameters Aave approves for each Spoke. The assessment considers the collateral pool tokens' market depth and the risk borne by Hub suppliers at launch.
- The Lend Spoke supply caps and the DAO's bootstrap supply.
- Each lend asset's utilization curve, Aave V4's standard kinked interest-rate strategy; for GHO the DAO may keep the curve's base rate at or above the Core Hub GHO base rate.

A separate **Avana Umbrella proposal** can later specify eligible Hub assets and Spokes, the fee-funded Avana Deficits Offset, staking terms and rewards. Approval of that proposal has no effect on whether the lending launch can proceed.

Mainnet deployment follows the internal audit, the external audit that opens after it, and governance approval.

- Website: https://avana.cc
- Sandbox (borrow and liquidation flows with simulated assets, no onchain transactions): https://app.avana.cc
- X: @avana_labs

## Motivation

Aave has $30B in deposits but only $12B in active loans. Billions of dollars in AMM liquidity earn trading fees, yet liquidity providers who want to borrow against their positions usually have to withdraw, giving up fees and, for concentrated liquidity, their chosen price range. We estimate addressable AMM LP collateral across Ethereum, Avalanche, Arbitrum and Base could reach $8 billion by 2028.

Aave was early to this market: Aave V1's Uniswap Market accepted Uniswap v1 LP tokens in 2020, and from 2021 the AMM Market accepted Uniswap v2 LP tokens and later wrapped Uniswap v3 positions. In 2025 a proposal for GHO borrowing against Uniswap v4 positions asked the Uniswap DAO for a $3.3M development grant plus 1.2M UNI released as borrowing reached $50M, $100M, $300M and $500M. That proposal did not advance past the RFC and Temp Check stage.

Aave V4's Hub-and-Spoke design lets an LP collateral market run with its own risk parameters and caps, isolated from Aave's core markets. Avana connects liquidity already deployed on established AMMs to Aave V4 and copies Aave wherever Aave has a deployed, audited way: its prices, its collateral factors, its liquidation bonus and its deficit mechanism. That gives GHO new borrowing demand backed by productive collateral, with no new oracle or liquidation machinery for the DAO to trust.

## Architecture

### Design overview

Every Aave V4 contract stays unmodified; custody and valuation sit in Avana's own contracts. Aave V4 accepts collateral only as ERC-20 reserves, and most AMM positions are NFTs, so the LPVault holds the position and a transfer-restricted vault token represents its credit on Aave V4. Uniswap v2 LP tokens are wrapped into position NFTs first and treated as Full range positions. The vault token moves only between the Hub, the AaveAdapter and the LiquidationModule, and every vault token is backed by the credit the LPVault records.

Each wallet gets one thin account proxy per market, created on its first pledge, with the AaveAdapter as its Aave position manager. Each market therefore has its own health factor and nothing is cross-collateralized: a price move in one market never liquidates a position in another. An account holds at most 16 positions.

### Markets and floor credit

A market is one pool and one fixed tick band. Each pool has two:

- **Full range:** the pool's usable tick range. A full-range position gets credit equal to its liquidity.
- **Custom range:** a band around the listing price, with the width set by the CDP Spoke's kind: Stable ±1%, Correlated ±5%, Volatile 0.345x–2.898x. The DAO can change a kind's default or override it for one pool in its listing; a listed band never changes.

A pledge names only the NFT. The adapter routes a full-range position to Full range, any other position to Custom range if it lies fully inside the band, and refuses anything else.

A position's collateral is its **floor credit**, fixed at pledge: `credit = L × min(r0, r1)`, what the position holds at each band edge divided by what one band unit holds there. Floor credit at the oracle price is never worth more than the position at any price, so a narrow position is credited less than its value, never more. Example on Base ETH/USDC 0.05%, at an illustrative 75% LTV: a $10,000 Full range position borrows up to $7,500; a $10,000 Uniswap "Wide" position in the Volatile band $6,700; a $10,000 ±0.3% position $5,555.

`listPool` refuses a Custom range band that does not contain Aave's price at execution, that is narrower than four tick spacings, or that is as wide as full range.

### How the Spokes are set up

Each chain has one Avana Hub. The money sits in the Hub; Spokes are entry points into it.

- **Lend Spoke, one per Hub.** Single assets go in: GHO, USDT, USDC and the like. Its draw cap is 0 on every asset, so nobody can borrow through it. Lenders use Aave's standard `supply` and `withdraw`, with no Avana contract in the path.
- **CDP Spokes (borrow side), by AMM and Spoke kind.** For example "Uniswap v3 Stable" on Ethereum and "Slipstream Volatile" on Base. On each CDP Spoke the vault tokens are the only collateral, each with a draw cap of 0, so they can be supplied as collateral but never borrowed. The debt reserves (the stable assets the DAO approves) take no supply on the CDP Spoke, so borrowing liquidity comes only from the Hub, which the Lend Spoke fills.
- **Borrowers reach the CDP Spoke only through Avana:** wallet → AaveAdapter → the wallet's account proxy for that market → CDP Spoke.

### The reference Spoke

An LP position is two tokens held together, so its price and risk rules come from those two tokens, and Avana does not set them itself. Each CDP Spoke names a **reference Spoke**: one of Aave's live V4 Spokes that already lists both pool tokens, for example an Aave Spoke that lists WETH and USDC. "Reference Spoke" is Avana's name for that role, not a new kind of Spoke. Avana deploys nothing there and never supplies or borrows through it; it only reads it.

| Taken from the reference Spoke | Used by Avana for |
|---|---|
| Each token's price, from that Spoke's own `AaveOracle` | The LPOracle's price of the LP position, read live |
| Each token's collateral factor | The proposed LP collateral factor: the lower of the two, or the other token's when one is borrow-only |
| Each token's max liquidation bonus | The vault-token reserve's max bonus: the higher of the two |
| Target health factor, health factor for the max bonus, bonus factor | The CDP Spoke's liquidation settings |

The price of an LP market therefore travels one path: Aave's price sources, the reference Spoke's `AaveOracle`, the market's LPOracle, then the vault-token reserve on the CDP Spoke.

Every Aave V4 Spoke already carries its own oracle and risk settings, so pointing at one adds no oracle or machinery for the DAO to trust. The prices and risk numbers behind an Avana LP market are ones Aave's risk service providers already set and watch. The reference Spoke is fixed when the CDP Spoke is registered. Listing requires each pool token to be that Spoke's reserve with the same decimals and its oracle to belong to that Spoke, and activation checks the copied settings (see Activation checks).

### Listing rules

Both pool tokens must be listed on the CDP Spoke's reference Spoke, with exactly one reserve each. Fee-on-transfer and rebasing tokens are excluded, Uniswap v4 pools must be hookless or use a hook on Avana's approved-hook list, and Slipstream positions must be unstaked. Aerodrome basic pools are out of scope.

## Lending

Public lending is open from day one. Anyone can supply a listed asset through the Lend Spoke, beside the Aave DAO's bootstrap supply, which the funding ARFC sizes and which is in place before any draw cap on that asset is raised.

- **What lenders earn.** The Hub supply rate. The Hub shares interest paid by borrowers after the liquidity fee set by Aave, in proportion to each lender's supply.
- **What lenders risk.** At launch any deficit remains on the affected Hub asset. If Avana Umbrella is later enabled, any deficit beyond its eligible coverage also remains on the Hub asset. Aave V4 keeps the deficit recorded and pays withdrawals while liquidity is available. The app discloses outstanding deficits and the backed value per share and stops building new supply transactions for the affected asset while a deficit remains. Aave controls whether to freeze the Lend Spoke reserve. Ordinary lending does not opt the lender into Umbrella slashing.
- **Withdrawals:** a lender can withdraw only idle liquidity. At high utilization, a withdrawal waits until borrowers repay or are liquidated.

Borrowing is bounded by the CDP Spokes' draw caps, which the DAO sets, and by the liquidity lenders have supplied. The Lend Spoke's supply cap, also set by the DAO, bounds total supply.

## GHO opportunity

### Revenue

Interest goes to the Hub's suppliers in proportion to their supply, after the DAO's liquidity fee, which goes to the Aave DAO treasury. Every lend asset uses Aave V4's standard kinked utilization curve, whose values the Aave DAO sets, with each borrower's risk premium added. For GHO the DAO may keep the curve's base rate at or above the Core Hub's GHO base rate, so Avana is never the cheaper way to borrow GHO.

Avana Labs takes no share of interest. The app fee and the contribution to the offset have different recipients.

- **Frontend fees go to Avana Labs.** The app charges 10 bps by default on every app action that moves value: supplying and withdrawing, pledging and withdrawing collateral, borrowing, repaying (also with collateral), swaps, the Loop product's loop (on the total borrowed), reduce leverage and close (on the debt repaid), Umbrella staking, unstaking and reward claims, and LP fee claims. Actions that move no tokens, such as Umbrella's cooldown, pay none. The app sends every other action as one call to Avana's routers (`AvanaBorrowRouter` for Borrow and Loop, `AvanaActionRouter` for Lend and Umbrella), so any wallet signs at most one signature and one transaction per action, and the fee is paid in that same transaction. Swaps go through CoW Protocol instead, as described below. The wallet signs its own fee amount; the router forwards it to the RiskModule's `feeRecipient`, holds nothing, and reverts any fee above 25 bps of the action's basis measured on chain. A pledge or a collateral withdrawal from a wallet that sends batches pays its fee instead as a plain ERC-20 transfer to the same `feeRecipient`, in the same one-confirmation batch as the router call; for that transfer the app enforces the 25 bps cap before building the batch. No contract sets a fee or takes one from users who call the protocol directly; direct contract calls pay no app fee. Avana commits to a ceiling of 25 bps without a new ARFC: the routers enforce it on chain for the fees they take, and the app enforces it for a fee paid as a plain transfer.
- **Liquidation fees fund the Avana Deficits Offset.** Before coverage is enabled, the 20% share of the Aave liquidation bonus keeps going to the existing fee recipient. Governance can change the destination for a Spoke and debt reserve to the offset's wallet. The full share then goes there automatically in the two pool tokens. The liquidation settles in kind. Operators batch conversions into the debt asset and add them to the offset's escrow. The later proposal will specify how to handle receipts above the proposed funding ceiling. The LP owner's trading fees remain theirs.
- **Swaps go through CoW Protocol, the way Aave's own interface does.** The swap page places CoW orders, which solvers fill in batch auctions at the best price they can find across venues, with protection from front-running and sandwich attacks. Avana's frontend fee travels in the order's appData as CoW's partner fee, the same mechanism Aave's interface uses for its swaps, so Avana adds no swap contract of its own. Native ETH sells use CoW's EthFlow, and smart-contract wallets use CoW's pre-signature. Later collateral swap and repay-with-collateral flows can use CoW's hooks and flash-loan router, the base of Aave's own versions of those flows. Liquidations and Loop steps do not use CoW: they must settle in one transaction, so they keep their on-chain routes.

How each router action takes the fee, in the same transaction as the action:

| Action | Router call | How the fee is paid |
|---|---|---|
| Borrow | `AvanaBorrowRouter.borrow` | Taken from the borrowed tokens before they reach the wallet |
| LP fee claim | `AvanaBorrowRouter.collectFees` | Taken from the claimed fees, in each pool token |
| Lend withdraw | `AvanaActionRouter.withdraw` | Taken from the withdrawn tokens |
| Umbrella unstake, reward claim | `AvanaActionRouter.unstake`, `claimRewards` | Taken from the tokens paid out |
| Repay | `AvanaBorrowRouter.repay` | Pulled from the wallet with the repaid amount, under one allowance or signature |
| Lend supply | `AvanaActionRouter.supply` | Pulled from the wallet with the supplied amount |
| Umbrella stake | `AvanaActionRouter.stake` | Pulled from the wallet with the staked amount |
| Add liquidity | `AvanaBorrowRouter.addLiquidity` | Pulled from the wallet with the two pool tokens |
| Pledge, withdraw collateral | `AvanaBorrowRouter.pledge`, `withdrawCollateral` | Pulled from the wallet on its own, in a debt reserve token |
| Loop, reduce leverage, close | `AvanaBorrowRouter.loop`, `deleverage`, `close` | Pulled from the wallet on its own |
| Repay with collateral | `AvanaBorrowRouter.repayWithCollateral` | Pulled from the wallet on its own |

A pulled fee needs the wallet's allowance or a Permit2 or ERC-2612 signature for the router. In every row the router sends the fee to the RiskModule's `feeRecipient`, emits `FeePaid`, and reverts a fee above 25 bps of the action's basis.

### Capacity

Aave determines the launch caps and any later increase. Its risk service providers can assess demand, concentrations and liquidation performance as the loan book grows. The offset balance neither sets the cap nor gates a borrow when Aave changes the cap.

### Revenue scenarios

Annual gross borrower interest at constant all-in rates of 4.5% and 9%, assuming GHO at $1 and debt equal to 25% of LP collateral value (a scenario assumption, not a proposed collateral factor). The interest is shared among the Hub's suppliers after the DAO's liquidity fee.

| Outstanding borrowing | LP collateral | Interest at 4.5% | Interest at 9% |
|---|---|---|---|
| 2M GHO | $8M | $90,000 | $180,000 |
| 10M GHO | $40M | $450,000 | $900,000 |
| 50M GHO | $200M | $2.25M | $4.5M |
| 500M GHO | $2B | $22.5M | $45M |

## Why LPs come to Avana

Avana gives a liquidity provider three things to do with a position that stays in its pool and keeps earning its trading fees:

- **Lend.** Supply GHO, USDC or USDT through the Lend Spoke and earn the Hub supply rate (see [Lending](#lending)).
- **Borrow.** Pledge the LP position and borrow GHO against it without leaving the pool (see [Borrowing and repayment](#borrowing-and-repayment)).
- **Loop.** Turn the borrowed GHO back into more of the same position, up to eight times in one transaction, so the position earns trading fees on more liquidity than the LP put in. Deleverage and close are one transaction each.

Looping is where the earnings change. The same $10,000 LP position, held as it is or looped once with Avana, at Ethereum rates of 1 December 2026:

| Loop | LP position → debt | Same LP, not looped | Looped with Avana | Extra per year | GHO borrowed |
|---|---|---|---|---|---|
| **Stable** | USDC/USDT → GHO, 5.5x | $840 a year (8.4%) | **$2,230 a year (22.3%)** | **+$1,390 (2.7x)** | 45,000 |
| **Blue-chip** | ETH/USDT → GHO, 3x | $3,480 a year (34.8%) | **$9,380 a year (93.8%)** | **+$5,900 (2.7x)** | 20,000 |
| **Blue-chip** | WBTC/USDC → GHO, 3x | $2,510 a year (25.1%) | **$6,470 a year (64.7%)** | **+$3,960 (2.6x)** | 20,000 |
| **Smart** | cbBTC/WBTC → WBTC, 5.5x | $660 a year (6.6%) | **$3,510 a year (35.1%)** | **+$2,850 (5.3x)** | – |

GHO is priced at the Core Hub rate (5.31%), the floor this proposal keeps for Avana. Fee APRs are each pool's 30-day average, and the stable and correlated bands earn twice their pool's average. Stable and Blue-chip Loops borrow GHO, so every looped dollar is new GHO demand: one $10,000 Stable Loop borrows 45,000 GHO. Smart Loops borrow an asset correlated with the collateral (USDC against USDC/USDT, WBTC against cbBTC/WBTC), so the debt keeps the collateral's price. The LoopHook design record gives the method, the swap costs and each loop's risks.

## Pricing, borrowing and liquidation

### Oracle and pricing

Each market has one immutable LPOracle, the price source of its vault-token reserve. It prices one unit of band liquidity at the fair price:

```
P       = (price0 / 10^d0) / (price1 / 10^d1)       each token's price from Aave V4's AaveOracle
s'      = clamp(√P, √A, √B)                          the band [A, B]
amount0 = U · (1/s' − 1/√B),  amount1 = U · (s' − √A)
answer  = amount0 · price0 / 10^d0 + amount1 · price1 / 10^d1     USD, 8 decimals, rounded down
```

- **Aave's price, read live.** Each token's price is `AaveOracle.getReservePrice` of its reserve on the CDP Spoke's [reference Spoke](#the-reference-spoke), the same call Aave uses to price that token as collateral, so Aave's CAPO caps apply and a source Aave repoints is followed on the next read. Aave's `price > 0` check is the only check; Avana adds an overflow bound ($10¹⁰ per token).
- **No staleness or sequencer check.** As in Aave V4, which reads no round time, and as Aave did when it removed the V3 sentinel in v3.7. A check that reverts would stop liquidations as well as borrows. A stale source is handled as for Aave's own reserves: monitoring alerts on source age, the risk steward freezes, and Aave governance repoints the source.
- **Pool-neutral.** The price never comes from the pool, so a trade or flash loan cannot move it. Outside the band the clamp gives the AMM's real one-token composition.
- **Uniswap v2.** The wrapped LP's liquidity is `lp · √(r0 · r1) / supply`, priced by the Full range formula: Aave's geometric LP formula, `2 · √(v0 · v1) / supply`, used at every price. A swap or donation cannot raise the credit.

Without Avana's former $1 stablecoin cap, a stablecoin above $1 is priced as Aave serves it. In a Stable ±1% band the effect is at most +0.25%; in a Full range USDC/USDT market it follows √p, about +2% at a $1.04 CAPO cap, the exposure Aave's own USDC collateral has at that price.

### Collateral factor and health

`Borrowing Capacity = Floor Credit × LPOracle Price × LP Collateral Factor`

The LP collateral factor is a DAO parameter. Avana proposes the lower of the two tokens' collateral factors on the reference Spoke, because at a band edge an LP holds only one token and must not borrow more than that token could; correlated pairs use an E-Mode-style Spoke and its factor. Aave lists stablecoins, and the borrowed token of each single-purpose Spoke, for borrowing only (collateral factor 0): a choice of what the Spoke lends, not a measure of the token's price risk. A pool holding one such token takes the other token's factor (USDC/WETH on the Ethereum Main Spoke takes WETH's), which never lends more than the riskier token would on its own; a pool of two such tokens (USDC/USDT) takes a factor the DAO sets for that pool at listing, as for any new collateral. The position's shape is already priced by the floor credit, so no second haircut is added. The listing records the LTV, and activation requires the Aave reserve's collateral factor to equal it; the lower-of-two rule itself is a listing convention, not an on-chain check.

Aave requires a health factor of at least 1.00 after borrowing. Its reserve permissions, draw caps and Hub liquidity also apply. The app recommends borrowing to a health factor of 1.10.

### Borrowing and repayment

- **Pledge.** The position moves into the LPVault; its liquidity stays in the pool. It must fit an active market. There is no borrower allowlist and no minimum debt.
- **Borrow.** The debt reserve must be approved and registered. Avana checks its collateral configuration and keeper registration. Aave enforces borrower health, reserve permissions, Hub liquidity and the draw cap. Borrowing works with no Avana Deficits Offset, no staking program and no coverage ratio.
- **Rate.** `Borrowing Rate = Drawn Rate × (1 + User Risk Premium)`, where the drawn rate comes from the asset's utilization curve.
- **Repay.** Anyone can repay any account's debt at any time. Avana adds no gate to repayment; only an Aave-side pause of the Spoke or a Hub halt can block it.
- **Repay with collateral.** In one transaction a helper flash-borrows the debt asset from the Aave V3 Pool, repays, withdraws part of one position, runs the wallet's swaps and repays the loan. The allowance lasts one call, covers part of one position, and reverts unless the health factor ends at least where it started.
- **Withdraw.** The position returns with its uncollected fees. A withdrawal that leaves debt must pass Aave's health check; a debt-free account always exits.
- **Loop, deleverage and close (Uniswap v4).** On a pool of an approved hook, the LP can loop a pledged NFT in one transaction, up to eight steps, with the final debt, health factor and liquidity checked against the LP's signed quote. Stable Loops (stable pairs) and Blue-chip Loops (ETH or BTC against a dollar stablecoin) borrow GHO, which is not a pool token: each step borrows GHO and swaps it into both pool tokens along two quoted Uniswap v4 routes of at most three hops, each with its own minimum output and a limit on the Loop pool's price, then adds both tokens to the same NFT. Smart Loops (a correlated pair whose debt is one of its own tokens: USDC/USDT with USDC or USDT, cbBTC/WBTC with WBTC) swap part of the loan into the other token through the Loop pool itself. A loop borrows only a pool token or a routed debt asset Avana governance has approved on the hook (GHO first); the risk steward can revoke one at once, and a revocation never blocks a deleverage or close. A deleverage or close flash-borrows the debt asset from the Aave V3 Pool, repays first, removes part of the NFT and swaps it back into the debt asset (for GHO, both tokens along quoted routes with their own minimums); a close repays the amount the LP quoted (all of the debt for an account's only NFT, never debt the account's other NFTs back) and returns the NFT, and Aave checks that release against any remaining debt. Only the AaveAdapter enters the hook's executor, inside the LP's own call, scoped to that wallet, position, debt reserve and kind of call (loop, deleverage or close). Every Loop pool has a dynamic fee priced by Uniswap Labs' audited StablePair (pegged pairs) or VolatilePair (other pairs) fee code, used unchanged.

### Liquidation

An account is liquidatable when its health factor falls below 1. Every liquidation is one transaction through Avana's LiquidationModule:

1. **Standard liquidation.** Any address calls the module, which calls the CDP Spoke's `liquidationCall`. Aave sizes the repayment toward the target health factor and applies its dynamic bonus.
2. **Burn.** The seized vault tokens are burned. They can go only to the module, so a direct `liquidationCall` from any other address reverts.
3. **Unwind.** Only liquidity worth the seized units at LPOracle prices is removed, from the position with the least excess credit first. The borrower keeps the rest of every NFT and all its fees, including Uniswap v2 fee growth since the pledge.
4. **Payout in kind.** Both pool tokens go to the liquidator, less the 20% share of the bonus in the same proportion. For enabled coverage that share goes to the Avana Deficits Offset. A rounding gap comes out of the liquidator's payout, never the borrower's or the offset's.

Because the liquidity is sized at the oracle price and a concentrated position is worth least when the pool sits at that price, a moved pool never shortens the liquidator's payout. Avana owns no swap route that could block a liquidation.

**Liquidation settings copied from Aave.** Each vault-token reserve's max liquidation bonus is the higher of its two tokens' on the reference Spoke, since the liquidator may end up holding either; the CDP Spoke's target health factor, health factor for the max bonus and bonus factor are the reference Spoke's. Activation checks both once; later changes on either Spoke are the DAO's.

**Example (USDC/USDT Custom range market).** Alice holds a band-wide position (A, $6,000, credit $6,000) and a ±0.1% position (B, $4,000, credit $3,600): $9,600 of credit at an 80% collateral factor, against 7,700 GHO of debt. A small move takes her health factor to 0.997, where Aave's bonus is 2%. The liquidator repays $1,000 and Aave seizes $1,020 of vault tokens, all unwound from A. With coverage enabled, 2 USDC and 2 USDT go to the Avana Deficits Offset. The liquidator receives about 508 USDC and 508 USDT. Alice keeps $8,580 of credit against $6,700 of debt and loses exactly the seized value.

**Committed operators.** Any address can liquidate. Avana's keeper liquidates every account below health factor 1 whatever its size and whether or not the bonus covers gas, and Avana pays its gas. Up to 16 keepers can be registered per chain; with none registered, new borrowing stops.

**What can stop liquidation.** No Avana control: Avana has no pause, and freezing a vault-token reserve or cutting its collateral factor leaves liquidation open. It stops only on an Aave-side Spoke pause or Hub halt, or while a token's Aave price source answers 0 or below, which stops Aave's own reserve of that token too and is repaired by repointing the source.

## Risk management

### Governance and controls

- **Aave DAO.** Owns and configures every Avana Hub and Spoke. Aave governance and its authorized stewards control draw and supply caps, collateral factors, bonuses, rate models, reserves and Hub controls within their respective mandates.
- **Approved hooks.** A Uniswap v4 pool with a hook is collateral only when Avana governance has approved the hook on the Uniswap v4 LPVault and registered the pool's exact key. A hook whose flags allow a remove-liquidity callback or a returned delta cannot be approved, so no hook can block a withdrawal or a liquidation. The list starts with Avana's LoopHook; more hooks can be approved later under the same rules, and removing one stops new loops through it without touching pledged positions. Approval is a governance call; the risk steward can remove a hook at once through a revoke-only call, like the other risk-reducing calls.
- **Avana settings.** Spoke registration, band defaults, pool listing, activation, debt reserve registration, hook approval and removal, hooked-pool registration, each Loop pool's fee mode and parameters, fee routing, keepers and the list of contracts the routers may call go through Avana's per-chain AccessManager. Risk-reducing calls have a 12-hour delay, with immediate access for the designated risk steward. Other governance calls wait 4 to 5 days. The later Umbrella proposal will specify coverage permissions and roles.
- **Upgrades.** The Hub and Spokes are Aave V4's standard contracts, upgradeable by the Aave DAO like its own. Avana's contracts are immutable: a new version is a new deployment that governance lists, and users move by repaying and re-pledging, with their NFTs staying theirs throughout. Avana Umbrella follows Aave's Umbrella and sits behind governance-owned proxies.
- **No Avana pause.** Repayment, fee collection, debt-free withdrawal and liquidation are never stopped by an Avana control.

### Activation checks

`RiskModule.activateMarket` refuses a market, with a named reason, unless (`AaveConfigLogic.checkActivation`):

- the LPOracle prices this market from the CDP Spoke's reference Spoke and the reserves and decimals named at listing;
- the Spoke reserve holds the vault token on the Spoke's Hub, recorded at the vault token's decimals;
- the vault token's draw cap is 0;
- receive-shares is off;
- the liquidation fee is 0;
- the collateral factor equals the market's listed LTV;
- the max liquidation bonus is the higher token's on the reference Spoke, and the CDP Spoke's liquidation settings are the reference Spoke's;
- the reserve's price source is the market's LPOracle.

An active market cannot be deactivated by Avana; later Aave-side changes are the DAO's.

### Market lifecycle

Avana has no market switch of its own. A market is frozen or deprecated on Aave, with Aave's freeze plus collateral-factor-0 pattern:

| Action | Frozen, collateral factor 0 |
|---|---|
| Pledge, add liquidity | Blocked (the frozen reserve refuses supply) |
| Borrow | Blocked by the collateral factor of 0 |
| Repay | Allowed |
| Withdrawal, release | Allowed once debt-free |
| Fee collection | Allowed |
| Liquidation | Allowed (Aave keeps the account's earlier collateral factor) |

A Spoke pause or a Hub halt blocks repayment, withdrawal and liquidation alike, so they are emergency stops, not a deprecation path. A depeg above 1% raises an alert and the Aave Protocol Guardian freezes the pool's reserves until the peg returns, with the `freezeReserve` it already holds on every Spoke. Re-listing a drifted pool is a governance call; existing positions keep their market and band.

### Deficits and Avana Umbrella

When liquidation leaves debt after the collateral is exhausted, Aave V4 records a deficit against the borrowing Spoke and the Hub asset that was drawn. At launch, that deficit stays on the affected Hub asset until an authorized party covers it. Launch assumes zero upfront Avana backstop capital and zero coverage from Aave Core's Umbrella.

#### Optional coverage after launch

Avana does not need a funded backstop to open a market. Users can pledge LP collateral and borrow what Aave approves from day one. If a market grows enough to justify extra protection, governance can enable the **Avana Deficits Offset** and **Avana Umbrella** for its approved exposure later.

`AvanaUmbrella` is Avana's fork of Aave V4's `UmbrellaSpoke` (BGD Labs, commit `b973d4fa8aafb048ee9023ffc6ecfcf7c4773c75`) and uses Aave's `UmbrellaStakeToken` and `RewardsController` unchanged. The fork keeps Aave's deficit accounting, events and staking model, so stakers and risk providers read the same model as for Aave Core. It changes five things, each covered by tests and offered upstream:

1. **The offset is escrowed.** The Umbrella holds Avana's first-loss funds itself as Hub supply. An offset increase reverts unless the covered Spokes' offsets fit in the escrow.
2. **Anyone can apply it.** Covering a deficit from the escrow and settling the rest need no operator.
3. **A funded offset survives reconfiguration.** The draft resets a Spoke's offset when the stake token is replaced or the Spoke is covered again, which would hand a funded first loss to stakers.
4. **Stakers get notice onchain.** Offset reductions, escrow withdrawals and slashing of a newly covered Spoke wait 22 days.
5. **Stake is Hub supply.** Stakers stake the supply shares of Aave V4's `TokenizationSpoke`, as the draft's interface expects. The Umbrella values them by the share price, with no price feed in the slashing path, and settles a slash in the same call.

The reasons and alternatives are in the [Umbrella design record](../../contracts/design/umbrella.md).

There are three different uses of a token such as USDC:

| Where the USDC sits | What it does |
|---|---|
| Earn / Lend | Supplies the Hub's lending liquidity. Ordinary lenders do not opt into staking or slashing. |
| Avana Deficits Offset escrow | Avana's first-loss funds, held by the Umbrella as its own Hub supply. They earn the Hub supply rate while they wait. Frontend fees still go to Avana Labs. |
| Umbrella stake | Opt-in stakers supply USDC through the Hub's `TokenizationSpoke` and stake the supply shares. They earn the supply rate plus rewards, and put the stake at risk of slashing. |

Escrow and stake are both Hub supply, so they are lent to the same borrowers whose deficits they cover. Covering from the escrow burns its supply shares and needs no free Hub liquidity. Slashing redeems the staked shares, so if the Hub has no free liquidity at that moment, the shares go to the slashed funds recipient and the amount stays pending until liquidity returns.

**What the stake covers.** Coverage names a Hub, its debt asset and the borrowing Spokes whose deficits are eligible. USDC stake covers recorded USDC borrowing deficits from those Spokes, whatever eligible LP pair secured the loan. It does not reimburse an LP for a fall in its collateral price. One USDC staking pool is shared by the covered Spokes on that Hub; the same capital is never counted once per Spoke. GHO and USDT have their own pools. Where several LP markets share a borrowing Spoke and debt asset, coverage includes that shared ledger rather than just one chosen LP market.

**Who bears the loss.** The Avana Deficits Offset takes the first-loss portion. Stakers can be slashed for the remaining eligible deficit, limited by the stake actually available. Any loss left after that stays on the affected Hub asset. A staking target is not funded protection, and neither Aave's treasury nor Aave Core's Umbrella is assumed to cover Avana.

For example, a Spoke has a 10,000 USDC deficit and a 2,500 USDC escrowed offset. In the liquidation that records the deficit, the escrow pays 2,500 and 7,500 is slashed from USDC stake and settled into the Hub. Slashing is limited by the stake actually available; anything left stays recorded on the Hub.

**How money reaches the Hub.** Avana adds the debt asset to the escrow with `fundDeficitOffset`, where it becomes the Umbrella's Hub supply. The offset manager sets each covered Spoke's offset within the escrow; one USDC never backs two Spokes. When a liquidation leaves a deficit on a debt reserve whose deficits are routed to the Umbrella, the LiquidationModule calls the Umbrella's permissionless `settle` with a fixed gas budget. The Umbrella burns escrow shares against the deficit, then slashes stake for the eligible remainder and settles it into the Hub in the same call. A failed settlement never blocks the liquidation: it emits an event and anyone can retry `settle`. Stake the Hub cannot pay out at that moment, or a stake of another asset, goes to the slashed funds recipient, who settles it with `coverPendingDeficit`. Reporting keeps the escrow balance, configured offsets, slashed funds awaiting settlement and eliminated deficits separate.

**Turning it on later.** When a Spoke is covered, any deficit it already carries is excluded from slashing, so new stakers do not inherit old losses. That exclusion is disclosed separately from Avana's funded commitment, and unlike the draft, a later reconfiguration never lowers a funded offset. Stakers get notice before their exposure grows: an offset reduction, an escrow withdrawal, and slashing of a Spoke newly covered while stake exists all wait 22 days. That is longer than the 20-day cooldown plus the 2-day unstake window, so a staker who disagrees can leave first, as proposed in the [discussion of TokenLogic's V4 framework](https://governance.aave.com/t/arfc-umbrella-on-aave-v4-coverage-framework-and-initial-market-parametrization/25623#post_2). The contract enforces it. An escrow withdrawal also reverts while a covered Spoke has a deficit its offset owes, and unless the remaining escrow still covers every offset. Removing coverage does not erase pending settlement.

#### Funding and proposed sizing

Once enabled, the existing 20% share of the liquidation bonus goes automatically to the offset's wallet in the LP's two tokens. It is not a 20% charge on stakers. The draft's separate additional slashing fee is configured to zero. Operators convert receipts into the affected debt asset and add them to the escrow; Avana's contracts perform no swap and use no revenue oracle. The escrow also earns the Hub supply rate. The offset is therefore built up continuously from every liquidation fee and from interest, not set once, and only what is actually in the escrow can be allocated to covered Spokes. The proposed floor and ceiling guide that funding decision.

- **Proposed replenishment floor after a payout.** One to two months of eligible realized earnings.
- **Proposed ceiling.** Six months of trailing eligible realized earnings, reviewed against the current loan book and treasury capacity.

These amounts are proposals for the later activation. They do not establish a fixed offset or a required funding amount at listing. Historical earnings guide sizing. Only escrowed funds in the debt asset count toward funded coverage. Funds above the ceiling can leave the escrow only by a withdrawal scheduled 22 days ahead, and only if every offset stays funded. The proposal will specify the measurement and allocation method, staker rewards, and the use of funds above the ceiling.

| Proposal | How the offset is sized | Where the money is | After a payout |
|---|---|---|---|
| TokenLogic's Aave V4 Umbrella ARFC | Fixed amounts per Core Hub asset (15,000 USDC, 15,000 USDT, 33 ETH), sized to projected exposure and to be revisited after three months. No automatic growth. | Not specified; the Aave DAO treasury. | Not specified. |
| Chaos Labs' February 2026 ARFC | Grows on a periodic schedule by a reinvestment factor (30% illustrative) of liquidation and SVR revenue, set by a risk oracle with capped updates. | A designated share of DAO revenue; the treasury keeps full discretion. | Resets to a baseline set by governance. |
| Avana's V4 Umbrella | Grows with the full 20% liquidation-fee share and the escrow's supply interest, within the proposed floor and ceiling. | Escrowed in the Umbrella as Hub supply. No Spoke's offset can exceed it. | Refilled by later fees toward the floor of one to two months of earnings. |

In all three, eligible losses above the offset go to Umbrella stakers. The reasoning is straightforward: reuse Aave's loss accounting, let Avana build its own first-loss funds from the revenue it earns and hold them where stakers can verify them, and make the remaining risk clear to stakers. [TokenLogic's V4 framework](https://governance.aave.com/t/arfc-umbrella-on-aave-v4-coverage-framework-and-initial-market-parametrization/25623) explains the link between the borrowing Spoke and the Hub asset bearing the loss. [LlamaRisk's coverage principles](https://governance.aave.com/t/llamarisk-insights-umbrella-coverage-principles-and-slashing-logic/23527) explain why coverage is for recorded debt deficits and limited by available capital; that article describes V3, while Avana uses the V4 implementation. The revenue link draws on the [Chaos Labs February proposal](https://governance.aave.com/t/arfc-revenue-indexed-deficit-offsets-for-umbrella/24000), with manual conversion into an onchain escrow rather than its proposed risk oracle. The proposed replenishment floor and ceiling come from [JosueMpia's February follow-up](https://governance.aave.com/t/arfc-revenue-indexed-deficit-offsets-for-umbrella/24000#post_5). These are design references, not endorsements of Avana.

### Reporting

Avana Labs publishes weekly usage and monthly revenue reports per chain, including debt, collateral, concentration, liquidations, deficits, and draw-cap and supply usage. Reports distinguish frontend fees paid to Avana Labs from liquidation fees routed to each enabled offset. Once coverage is active, they also show the funded balance, payments from the offset, amounts covered by stakers and any residual deficit.

## Evidence

The evidence below concerns the existing implementation on `main`, tested with the pinned Aave V4 release (`a3ef63e`). The revised launch and Umbrella design require new evidence for borrowing without coverage, liquidation fee routing, deficit settlement and the staking lifecycle.

| Check | What it covers | Source |
|---|---|---|
| Certora Prover | 12 gate confs: AaveAdapterAccounts, AaveAdapterRouting, FloorCreditMath, Hub, LPOracle, LPVaultV2, LPVaultV3, LiquidationModule, PlatformFlow, RiskModuleActivation, RiskModuleBands, VaultToken. Every rule verified with its vacuity check | [`contracts/certora/conf`](../../contracts/certora/conf), [`contracts/certora/README.md`](../../contracts/certora/README.md) |
| CI gates | `contracts` (long suite: deep invariants, fork, differential, SMTChecker), `security-slow` and `mutation-gate` | [`.github/workflows`](../../.github/workflows) |
| Branch coverage | 100% minimum for every file in `contracts/src`; one branch recorded as unreachable, with its reason | [`coverage-thresholds.json`](../../.github/security/coverage-thresholds.json) |
| Differential tests | Uniswap v2 LP value against Aave's `UniswapV2PriceProvider` geometric price; the `mulDiv` and `sqrt` facts the Certora specs assume, against an exact reference | [`contracts/test/differential`](../../contracts/test/differential) |

### Bugs found and fixed while hardening

| PR | Bug | Fix |
|---|---|---|
| #367 | A Uniswap v4 top-up netted tokens already sitting in the PositionManager against the payer's spend, so the minimums misfired and a stray balance could revert every top-up | Count the PositionManager's prior balance |
| #367 | A Uniswap v2 unwind burned a share of all the LP the NFT held, including LP sent straight to the wrapper | Burn only the record's LP |
| #372 | A front-run liquidation of a now-healthy account panicked in the bonus curve instead of returning Aave's own refusal | Read the bonus only below health factor 1 |
| #374 | A Uniswap v2 protocol fee switched on after a pledge could leave the credit above the LP | Count the pending fee whenever `kLast` is set |
| #378 | One wei in an emptied Avana layer blocked the DAO Deficit Offset | Keep the loss order by amount (caught by Certora `oneWeiCannotBlockTheOffset`) |
| #382 | A partial Uniswap v2 liquidation paid the borrower's fee growth to the liquidator | Burn only the LP that holds the unwound liquidity now |

### Limits

- **Fork verification.** Rerun the pinned Ethereum and Base suites against the revised launch and Umbrella design before deploying on either chain.
- **SMTChecker is report-only for AaveAdapter and LiquidationModule.** Both run out of time or memory on a hosted runner. Their properties are carried by Certora, the fuzz and the invariant tests.
- **Library facts are assumed.** The Certora specs summarize `mulDiv` and `sqrt` as exact floor division and integer square root, as Aave's own V4 library verification does for `mulDiv`. A differential test checks them against an exact reference, including the 512-bit path.
- **Audit.** The internal audit is under way; there has been no external audit and the bug bounty has not started. Vulnerability reports follow [`SECURITY.md`](../../SECURITY.md).

## Next steps

1. **Snapshot on this ARFC.** If feedback is positive, this ARFC goes to a Snapshot vote to confirm support for the assessment.
2. **Deployment and funding ARFCs,** as listed under What this ARFC asks, each with its own Snapshot, risk parameters and audit reports. Borrowing begins once Aave approves and executes the market setup and liquidity is available.
3. **AIPs.** If both Snapshots pass, the proposals go onchain as AIPs. Aave-side actions on Base go through the Aave DAO's Base executor. Each further chain needs its own ARFC.
4. **Optional Avana Umbrella activation.** After local verification, propose the covered Hub assets and Spokes, fee routing, funded offset policy and staking terms for governance approval.

## Conclusion

Avana brings AMM liquidity to Aave V4 as collateral. Aave approves the assets, risk parameters and draw caps. Users can borrow against eligible positions from launch while keeping their LP trading fees. A later proposal can use Avana's liquidation fee share to fund first-loss protection ahead of Avana Umbrella stakers for selected exposure.

## Disclosure

Avana Labs is the author of this proposal. We have not been compensated by any third party to publish it. This ARFC gathers community feedback on Avana and potential GHO borrowing capacity ahead of a mainnet deployment. Nothing here is legal, financial, tax or professional advice.

## References

Avana design records, in the public repository:
- [LP-vault credit](../../contracts/design/vault.md), [LPOracle](../../contracts/design/oracle.md), [RiskModule](../../contracts/design/risk.md), [AaveAdapter](../../contracts/design/adapter.md)
- [LiquidationModule](../../contracts/design/liquidation.md), [repay with collateral](../../contracts/design/periphery.md), [Uniswap v2 markets](../../contracts/design/uniswap-v2.md)
- [Lifecycle model and external assumptions](../../contracts/design/README.md)

Related discussions:
- [Temp Check] Aave's CDP for Uniswap V4 Positions: https://governance.aave.com/t/temp-check-aave-s-cdp-for-uniswap-v4-positions/21980
- [RFC] Aave's CDP for Uniswap V4 Positions (Uniswap forum): https://gov.uniswap.org/t/rfc-aave-s-cdp-for-uniswap-v4-positions/25568
- Gauntlet: Market Risks of Listing LP Tokens as Collateral: https://governance.aave.com/t/gauntlet-analysis-market-risks-of-listing-lp-tokens-as-collateral/10573

Aave deficit coverage (Umbrella):
- TokenLogic, [ARFC] Umbrella on Aave V4: Coverage Framework and Initial Market Parametrization: https://governance.aave.com/t/arfc-umbrella-on-aave-v4-coverage-framework-and-initial-market-parametrization/25623
- BGD Labs, UmbrellaSpoke for Aave V4 (aave-dao/aave-umbrella#4): https://github.com/aave-dao/aave-umbrella/pull/4
- LlamaRisk, Umbrella coverage principles and slashing logic: https://governance.aave.com/t/llamarisk-insights-umbrella-coverage-principles-and-slashing-logic/23527
- Chaos Labs, [ARFC] Revenue-indexed deficit offsets for Umbrella: https://governance.aave.com/t/arfc-revenue-indexed-deficit-offsets-for-umbrella/24000
- JosueMpia, February 10, 2026, reply on replenishment and the ceiling based on trailing earnings: https://governance.aave.com/t/arfc-revenue-indexed-deficit-offsets-for-umbrella/24000#post_5

Prior LP collateral work and research:
- https://medium.com/aave/the-uniswap-market-is-live-on-aave-protocol-12b5a4cc5e2
- https://governance.aave.com/t/renew-the-amm-market-assets/4918
- https://governance.aave.com/t/arc-add-support-for-defi-pulse-index-dpi/3576/22?
- https://governance.aave.com/t/limitations-of-a-market-for-uni-v2-collateral-be-created/545/2?u
- https://governance.aave.com/t/limitations-of-a-market-for-uni-v2-collateral-be-created/545/9?u
- https://governance.aave.com/t/arc-add-gelato-s-g-uni-erc20-uniswap-v3-positions-as-collateral-to-aave-s-amm-market/5687
- https://twitter.com/haydenzadams/status/1440461089133645835?s=20
- https://governance.aave.com/t/arc-implement-a-uni-v2-liquidity-pool-token-market-initial-discussion/645
- https://governance.aave.com/t/adding-uniswap-v3-nfts-as-collateral/11569
- https://governance.aave.com/t/arc-uniswap-v3-nft-as-collateral-for-minting-gho/10708
- https://governance.aave.com/t/arc-onboard-gamma-strategies-usdc-gho-uni-v3-collateral-to-mint-gho/10733
- https://governance.aave.com/t/arc-staked-atokens-a-new-aave-primitive-exploring-vote-escrow-economies/10406
- https://governance.aave.com/t/arc-erc4626-strategies-as-productive-collateral/10337
- https://governance.aave.com/t/arfc-strategic-opportunity-framework-for-friendly-forks-and-whitelabel-instances/21961
- https://governance.aave.com/t/direct-to-aip-onboard-usde-september-expiry-pt-tokens-on-aave-v3-core-instance/22620
- https://x.com/aave/status/1371761919682617347
- https://governance.aave.com/t/gauntlet-s-market-risk-assessment/3814
- https://www.comp.xyz/t/add-market-g-uni-erc20-uniswap-v3-positions/2324
- https://forum.sky.money/tags/c/collateral-onboarding/domain-work/28/uni-lp

## Copyright

Copyright and related rights waived via CC0.
