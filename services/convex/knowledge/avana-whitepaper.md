# Avana

## Collateral

A listed pool has two markets, Full range and Custom range. An NFT inside the band is credited once, at pledge, as a share of one unit of liquidity spread over the band. One vault-token base unit is one credit unit.

## Price

The LPOracle answers what one unit of band liquidity is worth now. It takes Aave V4's prices of the two tokens, clamps the price to the band, and values the resulting amounts. The guarantee is that credit times that answer is at most the position's value at the same price.

## Borrow Spoke

Each AMM integration has a CDP Spoke on an Aave V4 Hub. Lenders supply on a Lend Spoke. Borrowers draw the Hub's assets against the vault token. There is no Hub-to-Hub credit line in Avana's deployment.

## Loss

Aave controls borrowing caps. Markets can launch before Avana funds coverage. Governance can later enable the fee-funded Avana Deficits Offset and Avana Umbrella for an approved Hub asset and Spoke. The offset pays first, then Umbrella stakers absorb eligible remaining deficits. Any residual stays on the Hub asset.

## Liquidation Flow

Liquidation is open to every address. The module unwinds the position and repays. What remains goes to the owner. The valuation used for borrow power is recoverable value.
