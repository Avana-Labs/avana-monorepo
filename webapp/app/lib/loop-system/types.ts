import type { Address, Hex } from "viem"
import type { LoopCategory } from "./categories"

/**
 * Loop: an LP pledges a Uniswap v4 NFT in an Avana market, then the AaveAdapter's `loop()` borrows the market's
 * debt asset, swaps part of it into the pool's other token through the LoopHook pool and adds both to the same NFT,
 * up to eight steps in one transaction. Deleverage and Close run the reverse in one transaction.
 *
 * Every figure here comes from services/convex (markets, history, cashflow) or the chain (the NFT, the account, the
 * pool price, the hook's fee). Nothing is simulated in the browser except the quote's own arithmetic.
 */

export type LoopRange = { kind: "full" | "custom"; lowerPct: number; upperPct: number }

/**
 * One collateral band of a pool: an Avana market. Users never choose it: RiskModule.routeOf places an NFT in the band
 * its ticks fit when it is pledged, so a loop runs in the band of the NFT it loops.
 */
export type LoopBand = {
  slug: string
  marketId: string
  integrationId: number
  range: LoopRange
  tickLower: number
  tickUpper: number
  /** Max LTV (0..1). */
  collateralFactor: number
  liquidationThreshold?: number
  maxLeverage: number
  swapFeeApr: number
  tvlUsd: number
}

export type LoopFeeMode = "stable" | "volatile"

export type LoopToken = {
  address: Address
  symbol: string
  decimals: number
  priceUsd: number | null
}

export type LoopMarket = {
  poolVenue?: string
  poolMarketLabel?: string
  poolFeeTier?: string
  id: string
  chainId: number
  /** RiskModule market id (uint256, decimal). */
  marketId: string
  integrationId: number
  poolSlug: string
  poolId: Hex
  hook: Address
  pairLabel: string
  token0: LoopToken
  token1: LoopToken
  debt: LoopToken & { reserveId: string; borrowApy: number; riskPremiumBps?: number }
  debtRouted?: boolean
  category?: LoopCategory | null
  /**
   * The pool's dynamic fee: Uniswap Labs' StablePair for pegged pairs, VolatilePair for the others (the hook's
   * `feeMode`). The fee a swap pays is the hook's `quoteFee`.
   */
  feeMode: LoopFeeMode
  bands: LoopBand[]
  tickLower: number
  tickUpper: number
  collateralFactor: number
  liquidationThreshold?: number
  /** Lowest health factor a loop step may leave (e.g. 1.05); the signed `minHealthFactor` never goes below it. */
  minHealthFactor: number
  /** Maximum leverage: up to the best band's. */
  maxLeverage: number
  /** Swap-fee APR of the market's band over the last 24 h (0..1). Donations are one-off and never part of it. */
  swapFeeApr: number
  fixture?: boolean
  donations24hUsd: number
  netApyAtMax: number
  /** The leverage `netApyAtMax` is quoted at: the target health factor's, or 1 when levering does not pay. */
  targetLeverage?: number
  tvlUsd: number
  availableLiquidityUsd: number | null
  utilizationPct?: number
  hubId?: string
  hubLabel?: string
  status: "active" | "paused"
}

export type LoopHeroMetrics = {
  totalLiquidityUsd: number
  marketCount: number
  averageMaxApy: number
  averageMaxLeverage: number
}

export type LoopMarketRow = {
  href: string
  /** The loop market's id (`<pair>--<debt>`), what an action link names. */
  marketId?: string
  category?: LoopCategory | null
  swapFeeApr?: string
  protocol: string
  protocolName?: string
  protocolIconSymbol: string
  token0Symbol: string
  token1Symbol: string
  fee: LoopFeeMode
  asset: string
  borrowApy: string
  assetName?: string
  kind: "Loop"
  apy: string
  apyLabel: string
  apyLeverage?: string
  partnerRewards?: string
  leverage?: number
  points?: string
  availablePrimary?: string
  availableSecondary?: string
  rewardRows?: Array<{ label: string; value: string }>
  waitlistHref?: string
  collateralFactor: number
  liquidationThreshold?: number
  capacityFilledPct?: number
  hub?: string
  hubLabel?: string
  chainId?: number
  poolVenue?: string
  poolMarketLabel?: string
  poolFeeTier?: string
  tvlUsd?: number
  poolSlug?: string
}

/** A Loop market's Net APY at max leverage over time (percent, oldest first), ending at the current value. */
export type LoopNetApySeries = {
  values: number[]
  timestamps: number[]
  seeded: boolean
}

export type LoopFeaturedMarket = {
  marketId: string
  href: string
  category: LoopCategory | null
  pairLabel: string
  token0Symbol: string
  token1Symbol: string
  debtSymbol: string
  /** Net APY at max leverage, percent: the table's figure. */
  netApyPct: number
  netApyLeverage?: number
  series: LoopNetApySeries
}

export type LoopPageData = {
  markets: readonly LoopMarket[]
  heroMetrics: LoopHeroMetrics
  rows: readonly LoopMarketRow[]
  featured: readonly LoopFeaturedMarket[]
  pageSize: number
}

export type LoopPosition = {
  id: string
  marketSlug: string
  chainId: number
  marketId: string
  positionKey: Hex
  tickLower: number
  tickUpper: number
  liquidity: bigint
  collateralValueUsd: number
  debtValueUsd: number
  /** Account health factor; null without debt. */
  healthFactor: number | null
  collateralFactor: number
  leverage: number
  debtReserveIds: string[]
  sharesAccount: boolean
  unpledged?: boolean
  openedAtMs?: number
  /** Collateral-token price (USD) at which the loop is liquidated; only the Sandbox engine computes it. */
  liquidationPriceUsd?: number | null
}

export type LoopMarketCashflow = {
  swapFeeApr: number
  borrowApr: number
  donationsUsd30d: number
  swapFeesUsd30d: number | null
  /** Donations in the window whose share of a pledged NFT could not be verified. */
  donationsUnverified30d: number
}

/** One position's cash flow since it was first looped, from the indexer via Convex. Swap fees and donations never double-count: the indexer splits Donate out of fee growth. */
export type LoopPositionCashflow = {
  swapFeesUsd: number
  /** Donations attributed to this NFT; only those whose share the indexer verified at the Donate log. */
  donationsUsd: number
  /** Whether every donation in the window could be attributed (otherwise unverified donations are left out). */
  donationsVerified: boolean
  borrowInterestUsd: number
  debtPrincipalUsd: number
  /** One-time execution costs: the loops' own swap fees, and gas when an ETH price is known. */
  executionCostsUsd: number
  projectedInterestApyPct: number | null
  since: number | null
}

export type LoopTxHistoryRow = {
  id: string
  at: string
  timeLabel?: string
  kind: "loop" | "deleverage" | "close"
  amountLabel: string
  amountUsd?: number
  tokenAmountLabel?: string
  tokenSymbol?: string
  tokenSymbolSecondary?: string
  walletLabel?: string
  walletHref?: string
  txHashShort: string
  /** The full transaction hash: a session row this indexed row covers is dropped. */
  txHash?: string
}
