/**
 * A pool's collateral bands for the Borrow and Loop detail pages. Avana lists each pool as Avana markets with fixed
 * tick bands (a Full range market and a Custom band market); RiskModule.routeOf places a pledged NFT in the band its
 * range fits, so users never pick one. The section shows each band's range, size and risk terms.
 */
import { feeTierLabel } from "@/app/lib/borrow-system/fee-tier"

/** The fields of a Convex `markets` row (`collateralMarkets.list`) the bands read. */
export type CollateralMarketDoc = {
  chainId: number
  integrationId?: number
  marketId: string
  slug: string
  kind: "full-range" | "custom-range"
  active: boolean
  /** bytes32 pool key: a v2/v3/Slipstream pool address left-padded, or a v4 PoolId. */
  pool: string
  tokenDecimals: readonly number[]
  bandLower: number
  bandUpper: number
  suppliedUsd8: string
  ltvBps: number
  collateralFactorBps: number
  maxLiquidationBonusBps: number
  paused: boolean
  frozen: boolean
  integrationKind?: string
  /** The pool's current tick, when services/convex reports it. */
  poolTick?: number | null
  /** NFTs pledged in the band, when services/convex reports it. */
  positionCount?: number | null
  /** Collateral pledged in the band, USD, when services/convex reports it. */
  tvlUsd?: number | null
  /** The band market's name ("uni-USDC-USDS-100"), which ends on its pool's fee in hundredths of a basis point. */
  name?: string
  /** The Spoke the band market lists on. */
  spoke?: string
  /** The pool's two tokens. */
  tokens?: readonly string[]
}


/** services/convex's pool bands (lib/poolBands.ts): the pool's tick and, per band market, positions, TVL and range. */
export type PoolBandsReport = {
  tick: number | null
  bands: readonly {
    integrationId: number
    marketId: string
    positions: number
    tvlUsd: number
    inRange: boolean | null
  }[]
}

/** The band market's Borrow snapshot figures, when the Borrow data has them. */
export type CollateralBandFigures = {
  /** Collateral pledged in the band, USD. */
  tvlUsd?: number
  /** Debt the band's collateral backs over its collateral value, percent. */
  capacityFilledPct?: number
}

export type CollateralBand = {
  slug: string
  marketId: string
  kind: "full" | "custom"
  tickLower: number
  tickUpper: number
  /** Price range in token1 per token0 (human units); null at the full-range edges. */
  priceLower: number | null
  priceUpper: number | null
  tvlUsd: number | null
  /** 0..1. */
  ltv: number
  /** 0..1: Aave V4's collateral factor, the share of collateral value health counts. */
  liquidationThreshold: number
  /** 0..1. */
  liquidationBonus: number
  /** Borrowing the band's collateral backs and what is left at its LTV, USD; null when not reported. */
  capacityUsedUsd: number | null
  capacityRemainingUsd: number | null
  /** Whether the pool's current price is inside the band; null when the current tick is not reported. */
  priceInside: boolean | null
  /** Positions pledged in the band; null when not reported. */
  positions: number | null
  status: "active" | "paused" | "frozen" | "inactive"
  /** The pool's page on its venue; null on a local chain or an unknown venue. */
  venueHref: string | null
  /** The band's pool fee tier ("0.05%"), when its market's name gives it: a pair can list a pool per fee tier. */
  feeTier?: string | null
}

/** Uniswap's explore path name per chain. */
const UNISWAP_CHAINS: Readonly<Record<number, string>> = {
  1: "ethereum",
  10: "optimism",
  56: "bnb",
  130: "unichain",
  137: "polygon",
  8453: "base",
  42161: "arbitrum",
}
const LOCAL_CHAINS: ReadonlySet<number> = new Set([31337, 1337])
/** Ticks at or past these edges are a full range. */
const FULL_RANGE_TICK = 887_000

/** The pool's page on its venue: Uniswap explore (v2, v3, v4 by PoolId) or Aerodrome (Slipstream). */
export function venuePoolHref(integrationKind: string | undefined, chainId: number, pool: string): string | null {
  if (LOCAL_CHAINS.has(chainId) || !/^0x[0-9a-f]{64}$/i.test(pool)) return null
  const address = `0x${pool.slice(-40)}`.toLowerCase()
  const uniswapChain = UNISWAP_CHAINS[chainId]
  switch (integrationKind) {
    case "uniswap-v4":
      return uniswapChain ? `https://app.uniswap.org/explore/pools/${uniswapChain}/${pool.toLowerCase()}` : null
    case "uniswap-v3":
    case "uniswap-v2":
      return uniswapChain ? `https://app.uniswap.org/explore/pools/${uniswapChain}/${address}` : null
    case "slipstream":
      return chainId === 8453 ? `https://aerodrome.finance/liquidity?query=${address}` : null
    default:
      return null
  }
}

/** token1 per token0 at `tick`, in human units. */
export function priceAtTick(tick: number, decimals0: number, decimals1: number): number | null {
  if (Math.abs(tick) >= FULL_RANGE_TICK) return null
  const price = Math.pow(1.0001, tick) * 10 ** (decimals0 - decimals1)
  return Number.isFinite(price) && price > 0 ? price : null
}

const usd8 = (value: string) => {
  try {
    return Number(BigInt(value)) / 1e8
  } catch {
    return Number.NaN
  }
}

/**
 * The bands of the pool `pool` on `chainId`, Full range first then by market id. `figures` gives a band market's
 * Borrow snapshot (TVL, capacity filled) by slug; `currentTick` the pool's tick when known.
 */
export function buildCollateralBands(
  docs: readonly CollateralMarketDoc[],
  options: {
    chainId: number
    pool: string
    figures?: (slug: string) => CollateralBandFigures | null | undefined
    currentTick?: number | null
    /** Read first when present: the pool's tick and each band's positions, TVL and range state. */
    report?: PoolBandsReport | null
  },
): CollateralBand[] {
  const pool = options.pool.toLowerCase()
  return docs
    .filter((doc) => doc.chainId === options.chainId && doc.pool.toLowerCase() === pool)
    .sort(
      (a, b) =>
        Number(b.kind === "full-range") - Number(a.kind === "full-range") || Number(a.marketId) - Number(b.marketId),
    )
    .map((doc): CollateralBand => {
      const figures = options.figures?.(doc.slug) ?? null
      const reported = options.report?.bands.find(
        (band) =>
          band.marketId === doc.marketId && (doc.integrationId == null || band.integrationId === doc.integrationId),
      )
      const supplied = usd8(doc.suppliedUsd8)
      const tvlUsd = reported?.tvlUsd ?? doc.tvlUsd ?? figures?.tvlUsd ?? (Number.isFinite(supplied) ? supplied : null)
      const ltv = doc.ltvBps / 10_000
      // Nothing pledged backs no debt: that is a known $0, not a missing figure.
      const capacityUsedUsd =
        tvlUsd === 0
          ? 0
          : tvlUsd != null && figures?.capacityFilledPct != null
            ? (tvlUsd * figures.capacityFilledPct) / 100
            : null
      const [decimals0 = 18, decimals1 = 18] = doc.tokenDecimals
      const tick = options.report?.tick ?? options.currentTick ?? doc.poolTick ?? null
      return {
        slug: doc.slug,
        marketId: doc.marketId,
        kind: doc.kind === "full-range" ? "full" : "custom",
        tickLower: doc.bandLower,
        tickUpper: doc.bandUpper,
        priceLower: priceAtTick(doc.bandLower, decimals0, decimals1),
        priceUpper: priceAtTick(doc.bandUpper, decimals0, decimals1),
        tvlUsd,
        ltv,
        liquidationThreshold: doc.collateralFactorBps / 10_000,
        liquidationBonus: Math.max(0, doc.maxLiquidationBonusBps - 10_000) / 10_000,
        capacityUsedUsd,
        capacityRemainingUsd:
          tvlUsd != null && capacityUsedUsd != null ? Math.max(0, tvlUsd * ltv - capacityUsedUsd) : null,
        // A full range holds every price, so it is inside whether or not the pool's tick is reported.
        priceInside:
          reported?.inRange ??
          (doc.kind === "full-range" ? true : tick == null ? null : tick >= doc.bandLower && tick < doc.bandUpper),
        positions: reported?.positions ?? doc.positionCount ?? null,
        status: doc.frozen ? "frozen" : doc.paused ? "paused" : doc.active ? "active" : "inactive",
        venueHref: venuePoolHref(doc.integrationKind, doc.chainId, doc.pool),
        feeTier: feeTierLabel(doc),
      }
    })
}

const feeOf = (tier: string) => {
  const fee = Number.parseFloat(tier)
  return Number.isFinite(fee) ? fee : Number.POSITIVE_INFINITY
}

/** The pair's fee tiers, lowest first; one empty tier when the markets do not name theirs (the Sandbox). */
export function bandTiers(bands: readonly CollateralBand[]): string[] {
  return [...new Set(bands.map((band) => band.feeTier ?? ""))].sort((a, b) => feeOf(a) - feeOf(b))
}

/**
 * The market a tier shows for a range kind: the wallet's own, else the newest active one (a pool listed again routes
 * new LPs to its newest Custom range, the highest market id; the older market keeps its positions), else any. The
 * tier's other kind when it lists only one.
 */
export function tierBand(
  bands: readonly CollateralBand[],
  tier: string,
  kind: CollateralBand["kind"],
  ownSlug?: string | null,
): CollateralBand | null {
  const inTier = bands.filter((band) => (band.feeTier ?? "") === tier)
  const ofKind = inTier.filter((band) => band.kind === kind)
  const pool = ofKind.length > 0 ? ofKind : inTier
  const own = pool.find((band) => band.slug === ownSlug)
  if (own) return own
  return (
    [...pool].sort(
      (a, b) =>
        Number(b.status === "active") - Number(a.status === "active") || Number(b.marketId) - Number(a.marketId),
    )[0] ?? null
  )
}

/**
 * The market the section opens on: the wallet's own LP's, else the largest tier's Full range, on every pool, so the
 * section opens the same way everywhere (R2#19: WETH/USDC opened on Custom range and WBTC/WETH on Full range, by which
 * held more). The Custom range when the tier lists none.
 */
export function openingBand(bands: readonly CollateralBand[], ownSlug?: string | null): CollateralBand | null {
  const own = bands.find((band) => band.slug === ownSlug)
  if (own) return own
  const size = (list: readonly CollateralBand[]) => list.reduce((sum, band) => sum + (band.tvlUsd ?? 0), 0)
  const ofTier = (tier: string) => bands.filter((band) => (band.feeTier ?? "") === tier)
  const tier = bandTiers(bands).reduce<string | null>(
    (best, entry) => (best === null || size(ofTier(entry)) > size(ofTier(best)) ? entry : best),
    null,
  )
  if (tier === null) return null
  return tierBand(bands, tier, "full")
}
