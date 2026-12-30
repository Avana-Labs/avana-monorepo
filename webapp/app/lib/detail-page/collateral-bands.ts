/**
 * A pool's collateral bands for the Borrow and Loop detail pages. Avana lists each pool as Avana markets with fixed
 * tick bands (a Full range market and a Custom band market); RiskModule.routeOf places a pledged NFT in the band its
 * range fits, so users never pick one. The section shows each band's range, size and risk terms.
 */
import { maxBorrowLtv } from "@/app/lib/borrow-system/borrow-limits"
import { feeTierLabel } from "@/app/lib/borrow-system/fee-tier"

export type CollateralMarketDoc = {
  chainId: number
  integrationId?: number
  marketId: string
  slug: string
  kind: "full-range" | "custom-range"
  active: boolean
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
  poolTick?: number | null
  positionCount?: number | null
  tvlUsd?: number | null
  /** The band market's name ("uni-USDC-USDS-100"), which ends on its pool's fee in hundredths of a basis point. */
  name?: string
  spoke?: string
  tokens?: readonly string[]
}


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

export type CollateralBandFigures = {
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
  ltv: number
  liquidationThreshold: number
  liquidationBonus: number
  capacityUsedUsd: number | null
  capacityRemainingUsd: number | null
  priceInside: boolean | null
  positions: number | null
  status: "active" | "paused" | "frozen" | "inactive"
  venueHref: string | null
  feeTier?: string | null
}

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

export function buildCollateralBands(
  docs: readonly CollateralMarketDoc[],
  options: {
    chainId: number
    pool: string
    figures?: (slug: string) => CollateralBandFigures | null | undefined
    currentTick?: number | null
    report?: PoolBandsReport | null
  },
): CollateralBand[] {
  const pool = options.pool.toLowerCase()
  return docs
    .filter((doc) => doc.chainId === options.chainId && doc.pool.toLowerCase() === pool)
    .filter((doc) => !(doc.integrationKind === "uniswap-v2" && doc.kind === "custom-range"))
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
      // The listing's ltv is the collateral factor, where liquidation starts; borrowing stops at Max LTV.
      const ltv = maxBorrowLtv(doc.ltvBps / 10_000, doc.collateralFactorBps / 10_000)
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

export function bandTiers(bands: readonly CollateralBand[]): string[] {
  return [...new Set(bands.map((band) => band.feeTier ?? ""))].sort((a, b) => feeOf(a) - feeOf(b))
}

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

export function openingBand(bands: readonly CollateralBand[], ownSlug?: string | null): CollateralBand | null {
  const own = bands.find((band) => band.slug === ownSlug)
  if (own) return own
  const tier = bandTiers(bands)[0]
  if (tier === undefined) return null
  return tierBand(bands, tier, "full")
}
