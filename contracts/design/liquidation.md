# LiquidationModule design record

This record sets out what Avana Labs decided: how an Avana position is liquidated, how large Avana's cut of a liquidation is, and where the liquidation settings come from. It states the thesis and the reasons behind it, works each alternative through the same $10,000 example, keeps the strongest objections Avana Labs considered with its answer to each, and gives the conclusion.

## The thesis

An Avana borrower's collateral is a set of concentrated-liquidity NFTs. Aave never sees those NFTs. It sees a vault token: one unit per unit of floor credit, where floor credit is a lower bound on what the position is worth at any price. When the health factor falls below 1, the module does four things in one transaction:

1. **Aave liquidates as usual.** The module calls the Spoke's standard `liquidationCall`. Aave decides how much debt to repay (toward the target health factor) and what bonus to pay (its dynamic bonus).
2. **The seized vault tokens are burned.** The vault token's path rule lets seized units go only to this module, so a direct `liquidationCall` from any other address reverts.
3. **Only liquidity worth the seized units is unwound.** The value is measured at the market's LPOracle prices. The order is set by excess per unit of credit, lowest first: band-wide positions (no excess) go first and narrow positions go last. The borrower keeps the rest of every NFT and all of its fees. For a Uniswap v2 position, whose fees compound into the LP, the unwind burns only the LP that holds the unwound liquidity at the pair's √k now, so the fee growth since the pledge stays with the borrower too.
4. **The payout is in kind.** Both pool tokens go to the liquidator. Avana's share of the bonus, 20%, goes to the fee recipient in the same two tokens, split in the same proportion. Avana swaps nothing.

The module works the same way for both markets of a pool. In the Full range market every position spans the band, so the credit removed equals the units seized. In the Custom range market narrower positions are worth more than their credit, so the unwind removes less credit than units, and only as much liquidity as the seized value needs.

**Why least excess first.** The value removed is the same whatever the order: it always equals the seized units at oracle prices. Two things do change with the order.

- **Credit and supply stay matched.** A band-wide position loses exactly as much credit as Aave loses supply, so the account's credit and its Aave supply move together. Unwinding a narrow position first would strand credit with no supply behind it.
- **Less exposure to a moved pool price.** The tokens a narrow position holds are the most sensitive to the pool price straying from the oracle, so unwinding it last keeps the liquidation's exposure to a manipulated pool price as small as the account allows.

**Why the value is measured at the oracle price.** The tokens are paid out at the pool price, but the liquidity removed is sized at the oracle price. A concentrated position's holdings are worth the least at an external price when the pool sits at that same price. So whenever the pool price differs from the oracle, the tokens the liquidator receives are worth *at least* the seized units at the oracle price, and the liquidator is never short. Rounding works the same way: the credit to unwind is rounded down, and so is the liquidity the LPVault removes for it, so a partial unwind never removes more credit than it was asked for. Under the ARFC, a rounding gap comes out of the liquidator's payout, never out of the borrower, the reserve or the market's backing. (Security review S-01, 2 Dec 2026: rounding the liquidity up removed a few credit units more than the seizure burned, which broke the market's backing when the position was worth no more than its credit.) One exception: when Aave empties an account, a position left with at most one part in 10^9 of its worth (plus two units) is unwound whole, so rounding dust does not stay pledged. Liquidity worth more than the seized units stays with the borrower, except for the part that covers a deficit (below).

**The deficit case.** When Aave empties the account and debt is left, it reports that debt in every borrowed reserve as a Hub deficit. The liquidator still receives exactly what the seized units are worth. The account's remaining liquidity then covers the deficit first, and only up to the deficit. The module measures the deficit as the debt the liquidation did not repay: the debt reserve's debt before the call less the repayment, plus the whole debt of every other borrowed reserve. It values each at the price Aave itself used for that debt, the Spoke's own Aave oracle, and converts the total into vault-token units at the market's oracle, rounded up, with a margin of one smallest unit of each pool token for rounding. It unwinds liquidity worth those units with the same least-excess-first plan as the seizure, rounding each partial step up so the tokens are worth at least the deficit at oracle prices. Those tokens go to the debt reserve's liquidation fee recipient (the Avana Deficits Offset wallet once routed), which uses them to cover the deficit, and to no one else: with no recipient set, or one that refuses the tokens, nothing is unwound for the deficit and the liquidity stays with the borrower. A reserve with a deficit settler always has a recipient (design/umbrella.md, Decision 12). A refusal never blocks the liquidation: the module emits `RemainderRefused`, the monitor pages (M-39), stakers cover that deficit, and the leftover stays pledged until governance points the fee recipient elsewhere (Decision 13, Avana Labs' settled decision). (Security review S-02, 2 Dec 2026: paying the cover to the liquidator paid the deficit to it while the Umbrella covered the same deficit again.) When the remaining liquidity is worth less than the deficit, all of it is unwound and paid, as before. Before each borrowed reserve's settlement, the module asks that reserve's Umbrella to reserve the share of the deficit the paid cover is worth (`reserveDeficit`; all of it when the cover is worth the whole deficit, in proportion otherwise), so stakers are not slashed for a deficit the borrower's leftover pays for; the Avana Deficits Offset wallet eliminates it within the reservation window, 72 hours by default, after which it becomes slashable again (design/umbrella.md, Decision 12, Avana Labs' settled decision). An Umbrella that refuses the reservation emits `DeficitReservationFailed` and never blocks the liquidation. Each step of the cover must have `COVER_GAS` (1M) left before its unwind, so a liquidator who passes too little gas reverts the whole liquidation instead of skipping the cover.

Everything above the deficit stays with the borrower. Aave counts LP collateral at floor credit, so an emptied account can still hold liquidity worth well above its debt. Taking all of it would cost the borrower more than the loss it caused, and the Umbrella would also cover the same deficit. The credit left behind has no vault-token supply, because Aave seized all of it. The liquidation records a remint entitlement for that credit, so the borrower, or the keeper through `syncSupply`, can supply it again; the account has no debt left, so the borrower can then withdraw it. An account emptied with all its debt repaid keeps the rest, as above.

**How much the rest can be.** A position's worth over its credit (cap / credit) is 1.00x to about 1.09x on a ±10% band across shapes and prices. On the Volatile band (ticks ±10,640) it is 1.28x to 1.34x for a position at the center, and up to 2.44x for an edge position after the price crosses the band.

## Decision 1: partial in kind vs whole NFT vs swap to the debt token

### The $10,000 example

Alice has two NFTs in a USDC/USDT Custom range market:

- **A** spans the band: $6,000, credit worth $6,000.
- **B** is a narrow ±0.1% position: $4,000, credit worth $3,600.

Her vault tokens are worth $9,600, the LTV is 80%, and she owes $7,700. A small move takes her health factor to 0.997. Aave's bonus there is 2%. Aave repays $1,000 of debt toward the target and seizes $1,020 of vault tokens.

### (a) Partial in kind (chosen)

$1,020 of liquidity is unwound, all of it from A. B is not touched. The liquidator receives about 510 USDC and 510 USDT. Avana's 20% of the $20 bonus is $4, paid as 2 USDC and 2 USDT, so the liquidator nets $1,016 of tokens for $1,000 repaid.

Afterwards Alice holds A at $4,980 plus all of B ($4,000), with $8,580 of credit against $6,700 of debt. Her health factor rises to about 1.024: Aave's sizing aims for the target of 1.10, and this mock round is smaller than a full one. She lost $1,020: exactly the seized value, and nothing more.

### (b) Seize a whole NFT

Aave seizes $1,020 of vault tokens, but an NFT cannot be split by transfer, so the liquidator would take a whole one.

- If it takes A ($6,000), Alice loses $4,980 more than Aave seized. The protocol must then either refund her the difference, which means valuing and paying out the NFT on-chain, or let the liquidator keep it. Keeping it turns a 2% bonus into a 490% one.
- If it takes B, the same happens at $4,000.

Either way the "rest" has to be settled in some asset, and that brings back the very valuation and payout machinery that in-kind unwinding removes. The liquidator also receives an AMM position, not two tokens. That is harder to price and to hedge, and impossible to sell in the same transaction without unwinding it anyway.

### (c) Unwind, then swap to the debt token inside the protocol

This was the previous design (LPVaultSwap, settlement routes, payout escrow and pending settlement: about 3,000 lines). The module would unwind $1,020 and sell the USDC and USDT for GHO through a route Avana maintains, then pay the liquidator about $1,016 of GHO.

- The swap's price impact and MEV become the protocol's problem. On a long-tail pool a 1% sandwich on $1,020 costs $10, half the bonus, and the code needs slippage limits, route allowlists, a pending state for failed swaps and an escrow for the leftovers.
- Every one of those parts can block a liquidation. A paused route, a router upgrade or a depegged hop means the account cannot be liquidated at all.
- Liquidators already sell tokens every day on routes they choose and maintain. Avana would be rebuilding that, with less information and in front of an audit.

### Objections considered

**The design (in kind).** In-kind partial liquidation is the only form in which the liquidator gets exactly what Aave seized and the borrower loses exactly that. It needs no price from Avana beyond the oracle Aave already uses. It adds no route, escrow or pending state that could block a liquidation. The module is about 300 lines against the old 3,000.

**The case against.** "Nothing swapped on-chain" is false in practice. A flash-borrowing liquidator still swaps in the same transaction, so the routing cost and risk move to the liquidator, and the liquidator now sells two tokens instead of one. The objection's numbers on a $10,000 volatile ETH/long-tail position at a 2% bonus:

| Item | Amount |
|---|---|
| Gross margin | $156.80 |
| Gas for the liquidation and a 2–3 NFT unwind (about 1M gas at 30 gwei) | $90 |
| Selling the long-tail half | about $55 |
| Net to the liquidator | about $4 |

Its other points:

- One more NFT, or a gas spike, makes the liquidation unprofitable.
- Pushing a ±1% pool by 1% before the unwind takes about 0.5% of the unwound value.
- Liquidators who set minimums to protect against that will see their liquidations revert in exactly the volatile blocks.
- In a crash, $250k of a long-tail token dumped into $200k of depth makes each later liquidation worse.
- Small positions are the worst case: a $1,500 debt pays $30 of bonus, $24 net of Avana's cut, against more than $40 of gas, so it becomes a deficit.

Even the case against accepts that partial liquidation is better for borrowers than seizing a whole NFT, and that it beats the in-protocol swap on audit surface.

**Why Avana Labs kept the design.**

- **Gas and long-tail tokens.** These are real costs, but none of them is created by the in-kind form; it only makes them visible. A protocol swap pays the same gas and the same price impact, and adds its own.
- **Unprofitable liquidations.** The ARFC makes Avana's bot a committed operator that liquidates every account below 1 whether or not it is profitable, with gas paid by Avana. Profit-seeking liquidators are a second line, not the only one.
- **Draw caps and token depth.** Draw caps are sized to each pool token's market depth, which limits the crash dump the objection describes.
- **Narrow positions and pool manipulation.** Least-excess-first unwinds the narrowest positions last, so they are the least often exposed to a moved pool. Because the liquidity is sized at the oracle price, a moved pool never shortens the liquidator's payout; it only shifts which tokens the liquidator receives.
- **Small debts.** The cost is real, and Avana's own bot carries it. It liquidates every account below health factor 1 (`packages/liquidator/bot/src/pass.ts`), and its `FlashLiquidator` tops up a liquidation that sells at a loss, up to `maxTopUp`.

**Minimum debt: rejected.** Avana Labs decided not to add a minimum debt or a full-close threshold to the RiskModule. Avana's own bot closes small accounts whether or not they pay. A minimum would turn away small borrowers to solve a problem the committed operator already absorbs.

## Decision 2: the fee size

### The $10,000 example

The ARFC example: 4,998 vault tokens ($9,996) are seized at a 2% bonus for $9,800 of repaid GHO. The bonus inside is $196.

| Fee rule | Avana gets | Liquidator nets | Liquidator's minimum bonus for C = $150 of costs |
|---|---|---|---|
| 0% | $0 | $196 | 1.50% |
| **20% of the bonus (chosen)** | **$39.20** | **$156.80** | **1.88%** |
| 50% of the bonus | $98 | $98 | 3.00% |
| 10 bps of the repaid debt | $9.80 | $186.20 | 1.60%, but charged even at a zero bonus |
| A share of interest | depends on time, not on liquidations | $196 | 1.50% |

The fee is computed from Aave's own bonus at the health factor before the call: `seized · (bonus − 1) / bonus · 20%`. In the ARFC example that is 19.6 vault-token units ($39.20). It is paid as the same fraction of both unwound tokens.

### Why 20% of the bonus

- **Paid only when there is a bonus.** A fee taken from the bonus never makes a liquidation cost the liquidator more than the debt it repays.
- **Scales with the liquidation, not with the loan.** Unlike a flat bps of repaid debt, it is charged only in proportion to the liquidation that actually happens.
- **Leaves interest alone.** A share of interest would change the Aave DAO's revenue, which the ARFC promises not to touch.
- **Still clears early liquidations.** At 20% the liquidator keeps 80% of every bonus, so a 2% bonus still covers the costs of the committed operator's typical liquidation. At 50%, early liquidations at a 2% bonus would wait for a deeper bonus.
- **Paid in kind.** Collecting the fee in the pool's tokens needs no swap and no oracle beyond the one Aave used.

### Objections considered

**The case against.**

- **It delays liquidations.** With C as the liquidator's cost, a liquidation clears only when 0.8 · b · V > C. The fee therefore raises the bonus a liquidator waits for from C/V to C/(0.8V). For a $10,000 position with $180 of costs, that is 2.25% instead of 1.8%.
- **It deepens losses.** Since the bonus is a Dutch auction, the fee moves liquidations to a lower health factor and deeper losses. Every position whose costs fall between $156.80 and $196 is liquidated without the fee and left alone with it.
- **Borrowers pay for it.** Risk stewards may raise the bonus by about 25% to compensate, and that cost lands on borrowers.
- **Collecting in kind is costly.** Two extra transfers cost about $5 to collect $39.20, and the recipient builds up long-tail tokens to sell later.
- **Counter-proposal:** no fee below a 3% bonus, and 20% only of the bonus above 3%.

**Why Avana Labs kept the design.**

- **Profit-seeking liquidators are not the first line.** The committed operator liquidates regardless of margin, so the cost band the objection names is covered by an operator that does not price the fee.
- **The fee is capped in the code.** The RiskModule caps the share at `MAX_FEE_SHARE_BPS`, and the timelocked governance can lower it, or set the recipient to zero, which switches the fee off in this module. No code change is needed.
- **The counter-proposal changes the economics.** A threshold-based fee would make Avana's revenue zero in exactly the orderly liquidations the ARFC treats as the normal case. That is a change to the ARFC's economics, not to this module, and Avana Labs rejected it.
- **The two extra transfers are dust-checked.** Zero amounts are skipped, so a liquidation with a tiny fee pays no transfer.

**Conclusion.** Avana Labs kept the 20% share as the ARFC sets it. The setter and the zero-recipient switch are the safety valves.

## Decision 3: the liquidation settings, copied from Aave (Phase 2)

Aave V4 pays a dynamic bonus: each collateral reserve has a `maxLiquidationBonus`, and each Spoke has a `liquidationBonusFactor` (the share of the max bonus paid at health factor 1), a `healthFactorForMaxBonus` (below it the max bonus applies) and a `targetHealthFactor` (what a liquidation restores the account to). Before Phase 2 Avana used its own sample values: max bonus 104% (10,400), factor 50%, max bonus from 0.95 and target 1.10, which pays 2% at health factor 1.

The Phase 2 rule is to copy Aave wherever it has a deployed, audited way. An LP market's collateral factor already copies its tokens' (the lower of the two on the CDP Spoke's reference Spoke, the Aave V4 Spoke whose `AaveOracle` prices them; see the [oracle record](oracle.md)). The liquidation settings now come from the same Spoke:

- **Max liquidation bonus of each LP market = the higher of its two tokens' `maxLiquidationBonus` on the reference Spoke**, at each reserve's current dynamic config. At a band edge an LP is all one token, and the liquidator may end up holding either; the higher bonus is what Aave pays to liquidate the riskier of the two, so a liquidation of the LP is never less attractive than one of its tokens.
- **The CDP Spoke's liquidation config = the reference Spoke's** (`targetHealthFactor`, `healthFactorForMaxBonus`, `liquidationBonusFactor`), since V4 sets these per Spoke.

They are read on chain, as the collateral factors are: `09_ListMarkets` writes each market's bonus from the reference Spoke into `markets.json` for the Aave listing payload (`10`), `06_AaveDeploymentPayload` copies the liquidation config into each new CDP Spoke, and `RiskModule.activateMarket` refuses a reserve whose `maxLiquidationBonus` is not the higher token's (`"liquidationBonus"`) or a CDP Spoke whose liquidation config differs from the reference Spoke's (`"liquidationConfig"`), as it already refuses a collateral factor other than the listed LTV. The adapter rechecks these settings before new debt. Withdrawals and liquidations check the result of the operation: issued vault tokens must stay at or below total LP credit. Repayment stays available if Aave settings drift.

On the test networks the reference Spoke is a stand-in (`AaveV4ReferenceSpokeStandIn`) whose values are test values: Aave V3 Core's bonuses (USDC and USDT 104.5%, WETH 105%, wstETH 106%, others 105%) and Aave V4's config-engine default liquidation config (target 1.05, max bonus from 0.95, factor 100%). On Ethereum and Base they are whatever Aave's own Spoke carries when the market is listed.

### The $10,000 example

A WETH/USDC Full range position worth $10,000, collateral factor 80%, debt $8,010: health factor 0.9988, just liquidatable. Amounts are Aave's sizing toward the target, ignoring its dust rules; Avana's 20% share is Decision 2's.

| Settings | Bonus at HF 0.9988 | Debt repaid | Collateral seized | Bonus | Avana / liquidator | After: collateral / debt / HF |
|---|---:|---:|---:|---:|---|---|
| Old sample (max 104%, factor 50%, target 1.10) | 2.05% | $2,859.66 | $2,918.28 | $58.62 | $11.72 / $46.90 | $7,081.72 / $5,150.34 / 1.10 |
| Copied, test-network stand-in (WETH 105% > USDC 104.5%, factor 100%, target 1.05) | 5.00% | $1,954.76 | $2,052.50 | $97.74 | $19.55 / $78.19 | $7,947.50 / $6,055.24 / 1.05 |

With Aave's settings the borrower loses less collateral to the liquidation ($2,052 instead of $2,918) because Aave restores a lower target, but pays a higher bonus on what is seized; the liquidator's net $78 clears the costs Decision 1's objections count (about $40 of gas on a small position) where $47 often does not. Liquidations do not depend on that profit: Avana's bot liquidates every account below health factor 1, and the `FlashLiquidator` tops up loss-making ones (`maxTopUp`).

### Divergence from Aave kept

- **`liquidationFee = 0` on every vault-token reserve.** Aave's reserves may carry a protocol fee taken from the bonus. Avana's vault-token reserve must not: a vault token moves out of the Hub only to the LiquidationModule on seizure (`IVaultToken`), which burns it and pays Avana's 20% share in the unwound tokens (Decision 2), so a fee booked in vault tokens to Aave's fee receiver could never be paid out. The activation check keeps requiring it.

## Conclusion

Partial in kind is the only form in which the borrower loses exactly what Aave seized and the liquidator gets at least that much. It is also the only one in which Avana owns no swap path that could block a liquidation. Least-excess-first keeps credit and supply in step and keeps narrow positions out of the riskiest unwinds. Avana's fee is 20% of Aave's own bonus, paid in kind, and governance can turn it down or off.

## Invariants the tests check

`test/invariant/LiquidationModule.invariant.t.sol`, `test/fuzz/LiquidationModule.fuzz.t.sol`:

- **Health never falls.** No liquidation leaves an account less healthy, unless Aave closed it out into a deficit.
- **No value leaks.** All liquidity that leaves a position reaches the liquidator or the fee recipient, and the module keeps no token.
- **Credit loss stays within the seized units.** An account Aave did not empty loses at most the units seized, exactly. An emptied account can also give up its rounding dust: one part in 10^9 of its credit and two units. An emptied account keeps the liquidity its positions are worth above that. When its remaining debt became a deficit, it also gives up liquidity worth that deficit at oracle prices, rounded up, which goes to the fee recipient; it keeps the rest, with a remint entitlement for the credit left without supply.
- **The fee stays within its share.** The fee is at most the 20% share of the bonus, split in the same proportion of both tokens.
- **Every vault token stays backed.** Each vault token's supply stays within its market's credit, plus rounding.
