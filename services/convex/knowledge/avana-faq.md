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

## What health factor is safe?

The health factor compares the collateral's liquidation value with the debt; below 1.0 the position can be liquidated. The app shows four bands: Safe at 2.5 and above, Moderate from 1.75 to 2.5, Watch from 1.2 to 1.75, and At risk below 1.2. A lower health factor means a smaller price move can bring liquidation, so leave a buffer.

## What happens when my LP position goes out of range?

A concentrated position outside its price range holds a single token and stops earning swap fees until the price comes back into range. It stays pledged and keeps its value in that one token, which Avana's LP oracle prices at a fair price from both token feeds, kept within the market's band. Its health factor moves with that value, so a position far out of range can drift toward liquidation like any other collateral.

## What fees does Avana charge?

The Avana platform fee (front-end fee) is 10 bps (0.10%) by default of the value each action moves: lending, borrowing, repaying, swaps, pledging, Loop's loop, reduce leverage and close, Umbrella stake, unstake and reward claims, and LP fee claims. It is paid in the same transaction as the action and the contracts cap it at 25 bps (`MAX_FEE_BPS`). Actions that move no tokens, such as starting an Umbrella cooldown or redeeming points, carry no fee. Network gas and any swap price impact are separate from this fee.
