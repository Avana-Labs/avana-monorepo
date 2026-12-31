# Avana FAQ

## What is Avana?

Avana lists Uniswap v3, Uniswap v4 and Aerodrome Slipstream LP positions as collateral on Aave V4. A position inside a listed band is credited once, at pledge. The vault token is priced by that market's LPOracle from Aave V4's own token prices. Borrowing, interest and health are Aave's.

## Where does the price come from?

The LPOracle reads `AaveOracle.getReservePrice` on the CDP Spoke's reference Spoke. It does not read a Chainlink feed of its own, a pool spot price, or an AMM TWAP. Aave rejects a zero price. Avana adds only an overflow bound.

## Is there a circuit breaker?

No. Avana does not pause itself. A debt reserve or a keeper is removed by the Joint Configuration Safe at once, or by the governance Safe after 12 hours. Freezing or pausing an Aave reserve is Aave's control.

## Who governs a change?

Each chain has its own AccessManager. The governance Safe schedules listings and parameter changes. The delay is 4 to 5 days, or 12 hours for removing a debt reserve or a keeper. The Aave governance executor is admin and can cancel a scheduled call. The Emergency Guardian holds no role.

## What happens in a liquidation?

Anyone can liquidate. The Liquidation Flow unwinds the LP position, repays the debt and returns what is left. Borrow power uses recoverable value, not an optimistic net asset value.

## Do I keep the swap fees of a pledged LP position?

Yes. A pledged position stays in the pool and keeps earning its share of the pool's swap fees. The fees belong to the account that pledged it: the LPVault's `collectFees` pays the fees of an account's own positions to the recipient it names, and the app's Collect tab on a Borrow market claims them without unpledging the position.

## What happens to my LP position when I pledge it, and who holds it?

Pledging moves the LP position's NFT from the wallet into Avana's LPVault contract, which holds it as collateral. It still belongs to the wallet that pledged it: the position stays in its pool, keeps earning swap fees, and only that wallet, or an address it approves, can withdraw it. With no debt it can be withdrawn whole at any time. With debt, a withdrawal must leave the health factor at 1.0 or above, so repay first to take the whole position back.

## Can I lose my LP or part of it?

Yes, in three ways. If the debt grows or the LP's value falls until the health factor is below 1.0, it can be liquidated: part or all of the LP is sold to repay the debt, and the liquidator receives a bonus out of it. Whatever is left stays the owner's. The LP's own value also moves with its two tokens, including impermanent loss, whether or not it is pledged. And smart contracts carry risk. An LP with no debt against it cannot be liquidated.

## Does a loan have a due date?

No. A loan has no end date and no fixed payments. Interest is added to the debt over time, and any part of it can be repaid whenever the wallet chooses. The loan can stay open as long as the health factor stays at 1.0 or above.

## Where does the yield come from?

On Earn, the deposit APY is the interest borrowers pay on that asset, less the part Aave keeps as a reserve. An LP position earns its share of the pool's swap fees, pledged or not. A Leverage position earns those swap fees on a larger position and pays borrow interest on its debt; its Net APY is what remains. Umbrella stakers keep the supply rate and receive rewards for covering bad debt. All of these rates change over time.

## What health factor is safe?

The health factor compares the collateral's liquidation value with the debt; below 1.0 the position can be liquidated. The app shows four bands: Safe at 2.5 and above, Moderate from 1.75 to 2.5, Watch from 1.2 to 1.75, and At risk below 1.2. A lower health factor means a smaller price move can bring liquidation, so leave a buffer.

## What happens when my LP position goes out of range?

A concentrated position outside its price range holds a single token and stops earning swap fees until the price comes back into range. It stays pledged and keeps its value in that one token, which Avana's LP oracle prices at a fair price from both token feeds, kept within the market's band. Its health factor moves with that value, so a position far out of range can drift toward liquidation like any other collateral.

## What fees does Avana charge?

The Avana platform fee (front-end fee) is 10 bps (0.10%) by default of the value each action moves: lending, borrowing, repaying, swaps, pledging, Leverage's open, reduce leverage and close, Umbrella stake, unstake and reward claims, and LP fee claims. It is paid in the same transaction as the action and the contracts cap it at 25 bps (`MAX_FEE_BPS`). Actions that move no tokens, such as starting an Umbrella cooldown or redeeming AVA, carry no fee. Network gas and any swap price impact are separate from this fee.

## How does Leverage work?

Leverage raises the size of a pledged LP position in one transaction. The wallet signs one call, `AaveAdapter.loop`, and the LoopExecutor runs up to eight quoted steps on the same position: borrow on the account's Aave V4 position, swap the loan into the pool's two tokens, add them to the position and supply the new credit before the next draw. Stable Leverage and Blue-chip Leverage markets borrow GHO, Avana's main debt asset; Smart Leverage markets borrow one of the pool's own tokens. Reduce leverage and Close run the reverse in one transaction: a flash loan repays first, part of the position is removed and swapped back, and the loan is paid from the proceeds. Every quoted check is enforced on chain, so a failed check reverts the whole transaction. More leverage means a lower health factor.

## How does Umbrella staking work?

Umbrella covers bad debt (a deficit) left by a liquidation. A deficit is paid in this order: first the Avana Deficits Offset escrowed in the Umbrella, then the borrower's leftover liquidity, then Umbrella stakers, who can be slashed for the rest, and last Aave's suppliers. Stakers stake the borrowed asset's Aave supply shares, so they keep earning the supply rate and receive rewards on top. To unstake, start a cooldown of 20 days; after it the stake can be withdrawn during a 2-day window. The offset grows from 20% of each liquidation bonus.

## How do swaps work?

The Swap page trades through CoW Protocol, as Aave's app does: you sign an order and it is filled by solvers, which can take a short while. The shown price impact compares the USD value out with the USD value in. The Avana platform fee applies to swaps.

## What is AVA and how do I redeem it?

AVA is the name of Avana's reward points (they were shown as "pts" or "PTS" before). A wallet earns AVA three ways: quests on the Rewards page, such as a first swap (125), a first Leverage position (300) or a first Umbrella stake (200); 1 AVA for each whole dollar of Avana fee a transaction pays; and 100 AVA for every 30 days since the wallet's first action. AVA is redeemed on the Rewards page for a lower Avana fee, at any time, in blocks of 100: each 100 AVA takes 0.2 bps off for 30 days, and 1,000 AVA takes 2 bps off, the most redeemed discount a wallet can hold at once. Redeeming needs no transaction and carries no fee. A redemption made earlier keeps the discount and end date it was given.

## What can I borrow?

GHO is the Aave Hub's main debt asset on Avana. Borrow markets take a pledged LP position as collateral and lend against its recoverable value; how much you can borrow depends on the market's loan-to-value, and interest and health are Aave V4's. You can also lend (supply) assets to earn the supply rate.

## What is Sandbox?

Sandbox is a simulated network in the app. It needs no wallet and no real funds: actions run on a simulated engine in your browser tab, so you can try lending, borrowing, Leverage, swaps and Umbrella safely. Numbers in Sandbox are not live market data.
