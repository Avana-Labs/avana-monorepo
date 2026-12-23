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

/**
 * A band's range: Avana lists each pool as a Full range market and a Custom band market. `lowerPct` and `upperPct`
 * are the band's edges from its center price (Custom only).
 */
export type LoopRange = { kind: "full" | "custom"; lowerPct: number; upperPct: number }

/**
 * One collateral band of a pool: an Avana market. Users never choose it: RiskModule.routeOf places an NFT in the band
 * its ticks fit when it is pledged, so a loop runs in the band of the NFT it loops.
 */
export type LoopBand = {
  /** The band market's slug (the Borrow market). */
  slug: string
  marketId: string
  integrationId: number
  range: LoopRange
  tickLower: number
  tickUpper: number
  /** Max LTV (0..1). */
  collateralFactor: number
  /** 0..1 when services/convex reports it. */
  liquidationThreshold?: number
  maxLeverage: number
  swapFeeApr: number
  /** USD of collateral pledged in the band, when reported. */
  tvlUsd: number
}

/** `ILoopHook.FeeMode` of a configured pool. */
export type LoopFeeMode = "stable" | "volatile"

export type LoopToken = {
  address: Address
  symbol: string
  decimals: number
  /** USD per whole token, from the Convex price feed; null when no valid price is published. */
  priceUsd: number | null
}

/** One Loop market: an Avana market on a LoopHook pool, with the debt reserve its loops borrow. */
export type LoopMarket = {
  /**
   * The market's LP pool as its detail hero names it (T4): the Borrow pool's venue (before " · "), its Spoke label and
   * fee tier, for the identity chips of the detail page's loading shell.
   */
  poolVenue?: string
  poolMarketLabel?: string
  poolFeeTier?: string
  /** URL slug, `/loop/markets/<id>`. */
  id: string
  chainId: number
  /** RiskModule market id (uint256, decimal). */
  marketId: string
  integrationId: number
  /** The Borrow list's pool slug of the same market: the key of the wallet's chain references. */
  poolSlug: string
  /** v4 PoolId (bytes32). */
  poolId: Hex
  /** The approved LoopHook the pool uses; `loop()` is sent with it as `expectedHook`. */
  hook: Address
  /** "USDC / USDT". */
  pairLabel: string
  token0: LoopToken
  token1: LoopToken
  /** `riskPremiumBps`: the market's collateral risk inside `borrowApy` (the Hub rate × (1 + it)), for its green "+X%". */
  debt: LoopToken & { reserveId: string; borrowApy: number; riskPremiumBps?: number }
  /** The debt is not one of the pool's tokens (GHO): each step swaps it into both tokens through routed swaps. */
  debtRouted?: boolean
  /** Stable, Blue-chip or Smart Loop; null when the market fits none. */
  category?: LoopCategory | null
  /**
   * The pool's dynamic fee: Uniswap Labs' StablePair for pegged pairs, VolatilePair for the others (the hook's
   * `feeMode`). The fee a swap pays is the hook's `quoteFee`.
   */
  feeMode: LoopFeeMode
  /** The pool's collateral bands (Avana markets); the fields above and below describe the pool across them. */
  bands: LoopBand[]
  /** The canonical band's listed range (the Full range band when there is one). */
  tickLower: number
  tickUpper: number
  /** 0..1, up to the best band's. Aave V4 values health with the collateral factor. */
  collateralFactor: number
  /** 0..1, shown next to CF in the table; services/convex does not report it yet. */
  liquidationThreshold?: number
  /** Lowest health factor a loop step may leave (e.g. 1.05); the signed `minHealthFactor` never goes below it. */
  minHealthFactor: number
  /** Maximum leverage: up to the best band's. */
  maxLeverage: number
  /** Swap-fee APR of the market's band over the last 24 h (0..1). Donations are one-off and never part of it. */
  swapFeeApr: number
  /** The swap-fee APR is the test network's stand-in (lib/market-fixtures). */
  fixture?: boolean
  /** Donations to the pool over the last 24 h (USD): one-off, shown apart. */
  donations24hUsd: number
  /**
   * The headline Net APY (0..1): swap fees on the looped value minus borrow interest, at `targetLeverage`
   * (`loopHeadline`): the figure `loopNetApy` gives at that leverage, as a review shows it.
   */
  netApyAtMax: number
  /** The leverage `netApyAtMax` is quoted at: the target health factor's, or 1 when levering does not pay. */
  targetLeverage?: number
  tvlUsd: number
  /** What the debt reserve can still lend (USD); null while services/convex does not report it. */
  availableLiquidityUsd: number | null
  utilizationPct?: number
  hubId?: string
  hubLabel?: string
  status: "active" | "paused"
}

/** Headline metrics of the Loop page, summed over the markets the table lists. */
export type LoopHeroMetrics = {
  totalLiquidityUsd: number
  marketCount: number
  averageMaxApy: number
  averageMaxLeverage: number
}

/** One row of the explore table. */
export type LoopMarketRow = {
  href: string
  /** Stable, Blue-chip or Smart Loop (the table's tabs); null when it fits none. */
  category?: LoopCategory | null
  /** The pool's swap-fee APR (donations excluded), formatted. */
  swapFeeApr?: string
  /** Pool pair label ("USDC / USDT"): the collateral is the pledged NFT of this pool. */
  protocol: string
  protocolName?: string
  /** Token whose icon stands for the pool (the non-debt token). */
  protocolIconSymbol: string
  /** The pool's two tokens, for the Collateral cell's paired icons. */
  token0Symbol: string
  token1Symbol: string
  /** The pool's fee mode (StablePair or VolatilePair). */
  fee: LoopFeeMode
  /** Debt asset symbol. */
  asset: string
  /** Debt reserve borrow APY ("5.00%"). */
  borrowApy: string
  assetName?: string
  kind: "Loop"
  apy: string
  apyLabel: string
  /** The leverage `apy` is quoted at ("2.61×"). */
  apyLeverage?: string
  /** The Leverage column's text ("2.61×"). */
  partnerRewards?: string
  /** The Leverage column's figure as a number (2.61), what the column sorts on. */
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
  /** The detail hero's chips and figure, for its loading shell on a first visit (T4). */
  poolVenue?: string
  poolMarketLabel?: string
  poolFeeTier?: string
  tvlUsd?: number
  /** The Borrow pool's slug (LoopMarket.poolSlug): the key of the wallet's LP in the session's Loop positions. */
  poolSlug?: string
}

/** A Loop market's Net APY at max leverage over time (percent, oldest first), ending at the current value. */
export type LoopNetApySeries = {
  values: number[]
  /** Unix seconds of each value. */
  timestamps: number[]
  /**
   * True while the market has fewer than two points: the line is the current Net APY held flat over the last 7 days,
   * replaced by the real series as the stored rates arrive.
   */
  seeded: boolean
}

/** A card of the Loop page's Featured carousel. */
export type LoopFeaturedMarket = {
  /** The Loop market's id (its page slug). */
  marketId: string
  href: string
  category: LoopCategory | null
  pairLabel: string
  token0Symbol: string
  token1Symbol: string
  debtSymbol: string
  /** Net APY at max leverage, percent: the table's figure. */
  netApyPct: number
  /** The leverage `netApyPct` is quoted at. */
  netApyLeverage?: number
  series: LoopNetApySeries
}

export type LoopPageData = {
  markets: readonly LoopMarket[]
  heroMetrics: LoopHeroMetrics
  rows: readonly LoopMarketRow[]
  /** The Featured carousel: the best market of each category, then the rest by Net APY (at most 6). */
  featured: readonly LoopFeaturedMarket[]
  pageSize: number
}

/** A pledged NFT in a Loop market, read from the chain for the connected wallet. */
export type LoopPosition = {
  /** `loop:<chainId>:<marketId>:<positionKey>`. */
  id: string
  /** The LP market's (Borrow pool) slug: the position backs every Loop market of that pool. */
  marketSlug: string
  chainId: number
  marketId: string
  positionKey: Hex
  tickLower: number
  tickUpper: number
  liquidity: bigint
  /** USD value Avana credits for this NFT (the account's collateral value, this record's share). */
  collateralValueUsd: number
  /** USD of the account's debt in the market's debt reserve, interest included. */
  debtValueUsd: number
  /** Account health factor; null without debt. */
  healthFactor: number | null
  /** Account collateral factor (0..1) Aave values health with. */
  collateralFactor: number
  /** The account's value / (value − debt). */
  leverage: number
  /** Debt reserves of the LP market's tokens the account already owes. */
  debtReserveIds: string[]
  /** Whether the account holds other NFTs in the market (its debt is then shared). */
  sharesAccount: boolean
  /** An LP NFT still in the wallet: the loop pledges it in the same batch (B1q). */
  unpledged?: boolean
  /** When the loop was opened (ms); only the Sandbox engine records it. */
  openedAtMs?: number
  /** Collateral-token price (USD) at which the loop is liquidated; only the Sandbox engine computes it. */
  liquidationPriceUsd?: number | null
}

/** Market-level cash flow on the detail page, recurring rates only plus one-off events listed apart. */
export type LoopMarketCashflow = {
  /** Trailing swap-fee APR of in-range liquidity (0..1), donations excluded. */
  swapFeeApr: number
  /** Debt reserve borrow APR (0..1). */
  borrowApr: number
  /** Donations to the pool in the trailing window (USD), shown apart: one-off and outside the APR. */
  donationsUsd30d: number
  /** Swap fees paid to LPs in the trailing window (USD), donations excluded; null while not reported. */
  swapFeesUsd30d: number | null
  /** Donations in the window whose share of a pledged NFT could not be verified. */
  donationsUnverified30d: number
}

/**
 * One position's cash flow since it was first looped, from the indexer via Convex.
 * Swap fees and donations never double-count: the indexer splits Donate out of fee growth.
 */
export type LoopPositionCashflow = {
  swapFeesUsd: number
  /** Donations attributed to this NFT; only those whose share the indexer verified at the Donate log. */
  donationsUsd: number
  /** Whether every donation in the window could be attributed (otherwise unverified donations are left out). */
  donationsVerified: boolean
  /** Current debt − (Σ borrowed − Σ repaid). */
  borrowInterestUsd: number
  /** Σ borrowed − Σ repaid. */
  debtPrincipalUsd: number
  /** One-time execution costs: the loops' own swap fees, and gas when an ETH price is known. */
  executionCostsUsd: number
  /** Projected borrow interest APY on the current debt (drawn rate with the account's risk premium). */
  projectedInterestApyPct: number | null
  since: number | null
}

export type LoopTxHistoryRow = {
  id: string
  at: string
  timeLabel?: string
  kind: "loop" | "deleverage" | "close"
  amountLabel: string
  /** The amount in USD at the debt reserve's current price; absent when not priced. */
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
