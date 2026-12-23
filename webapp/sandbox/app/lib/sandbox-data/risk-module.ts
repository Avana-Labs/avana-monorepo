/**
 * Sandbox: the Risk Module rows (`risk.factors`) and the Borrow pool Key Statistics (`keyStats`)
 * the detail hydration reads serve on a chain, built from a market's snapshot figures.
 *
 * Labels, descriptions, value formats and Low / Moderate / High thresholds follow
 * services/convex `lib/riskModule.ts` (that module reads Convex tables, so it is not bundled here).
 * Capacity used is Total Pledged over the market's Deposit capacity, and the pool TVL is the pool whose 24h fees
 * earn the market's one fee APR. Figures the snapshot does not carry (price gap, band headroom, keepers) are
 * simulated deterministically per market.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { sandboxDeficitLabel, sandboxHubDeficitUsd } from "./hub-deficits"

type Level = "low" | "moderate" | "high"
type Factor = {
  id: string
  label: string
  level: Level | null
  value: string | null
  description: string
  translateValue?: boolean
  ratesBorrow?: boolean
}

const THRESHOLDS = {
  // On Aave's scale (`collateral-risk`): stable pairs and ETH LSTs Low, blue chips Moderate, governance and exotic High.
  collateralRiskPremium: { moderate: 2_000, high: 4_000 },
  poolVsOracle: { moderate: 1, high: 3 },
  bandPosition: { moderate: 10, high: 3 },
  liquidationDepth: { moderate: 10, high: 3 },
  debtLiquidity: { moderate: 80, high: 95 },
  capacityUsed: { moderate: 80, high: 95 },
  keeperCoverage: { moderate: 2, high: 1 },
} as const

const DESCRIPTIONS: Record<string, string> = {
  collateralRiskPremium:
    "Aave V4 collateral risk for this collateral. Borrowers pay the base rate times one plus this premium. It is the only row here that changes the borrow rate.",
  oraclePrice:
    "Whether the Avana LP oracle can price the collateral now. It cannot when Aave refuses a token price or a price is above its cap; borrowing and liquidations then wait for a price.",
  poolVsOracle:
    "Gap between the pool's last trade price and the fair price the LP oracle takes from Aave's token prices. The oracle uses the fair price, so a large gap means the pool is out of line with the market.",
  bandPosition:
    "How far the pool price can move before it leaves this market's band. Outside the band, the oracle clamps the price to the band edge and new positions around the current price no longer fit the market.",
  liquidationDepth:
    "Pool liquidity compared with the debt its markets back. Liquidations pay out in pool tokens that keepers sell into the pool, so a thin pool means more slippage.",
  debtLiquidity:
    "Share of the borrowable asset's Hub liquidity already lent out. Past the rate curve's kink, rates rise fast and less is left to borrow or withdraw.",
  capacityUsed:
    "How much of the cap Aave V4 set for this Spoke is already used. At the cap, new deposits or borrows stop.",
  keeperCoverage:
    "Active keepers registered on Avana's risk module. Keepers run liquidations; with none, the risk module blocks every new borrow.",
  reportedDeficit:
    "Debt that liquidations could not cover, reported by the Spokes to the Hub, as a share of what they owe.",
}

const up = (v: number, t: { moderate: number; high: number }): Level => (v >= t.high ? "high" : v >= t.moderate ? "moderate" : "low")
const down = (v: number, t: { moderate: number; high: number }): Level => (v < t.high ? "high" : v < t.moderate ? "moderate" : "low")
const pct = (v: number, digits = 2) => `${v.toFixed(digits)}%`
const pctShort = (v: number) => pct(v, v >= 10 ? 1 : 2)
function compactUsd(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000) return `$${(value / 1_000).toFixed(2)}K`
  return `$${value.toFixed(2)}`
}

const factor = (id: string, label: string, level: Level | null, value: string | null, extra: Partial<Factor> = {}): Factor => ({
  id,
  label,
  level,
  value,
  description: DESCRIPTIONS[id] ?? "",
  ...extra,
})

/** A deterministic number in [0, 1) per market and field. */
function unit(slug: string, field: string): number {
  let h = 2166136261
  for (const ch of `${slug}:${field}`) {
    h ^= ch.charCodeAt(0)
    h = Math.imul(h, 16777619)
  }
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296
}

const num = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback)

/** Full-range venues (v2-style and weighted pools) never leave a band. */
const isFullRange = (slug: string) => /(^|-)v2-|^bal-|^curve-|aero-basic/.test(slug)

function premium(snapshot: any): Factor {
  const bps = Math.round(num(snapshot.premiumBps))
  return factor("collateralRiskPremium", "Collateral risk premium", up(bps, THRESHOLDS.collateralRiskPremium), `${pct(bps / 100)} (${bps} bps)`, {
    ratesBorrow: true,
  })
}

function debtLiquidity(snapshot: any): Factor {
  // A Spoke line reads its Hub market's utilization (`hub-spoke-ledger`): the row describes the Hub's liquidity.
  const u = num(snapshot.hubUtilizationPct ?? snapshot.utilizationPct)
  return factor("debtLiquidity", "Hub utilization", up(u, THRESHOLDS.debtLiquidity), pctShort(u))
}

/** A capacity label ("$781.0M", "$25K", "1,200,000") in USD; null when it is not a figure. */
export function parseUsdLabel(label: unknown): number | null {
  if (typeof label !== "string") return null
  const match = label.replace(/[$,\s]/g, "").match(/^(-?\d+(?:\.\d+)?)([KMB])?$/i)
  if (!match) return null
  const scale = { K: 1e3, M: 1e6, B: 1e9 }[(match[2] ?? "").toUpperCase() as "K" | "M" | "B"] ?? 1
  const value = Number(match[1]) * scale
  return Number.isFinite(value) ? value : null
}

/** The market's Deposit capacity in USD, from its Protocol Parameters; null when not listed. */
export function depositCapacityUsd(riskParameters: any): number | null {
  const rows: any[] = Array.isArray(riskParameters) ? riskParameters : (riskParameters?.parameters ?? [])
  const row = rows.find((parameter) => parameter?.id === "depositCapacity" || parameter?.id === "supplyCap")
  const value = parseUsdLabel(row?.value)
  return value != null && value > 0 ? value : null
}

/** The market's Borrow capacity in USD, from its Protocol Parameters; null when not listed. */
export function borrowCapacityUsd(riskParameters: any): number | null {
  const rows: any[] = Array.isArray(riskParameters) ? riskParameters : (riskParameters?.parameters ?? [])
  const row = rows.find((parameter) => parameter?.id === "borrowCapacity" || parameter?.id === "borrowCap")
  const value = parseUsdLabel(row?.value)
  return value != null && value > 0 ? value : null
}

/**
 * Capacity used. A Spoke borrowable asset: borrowed over its Borrow capacity (its credit line). Any other market: Total
 * Pledged (supplied) over its Deposit capacity.
 */
function capacityUsedPct(snapshot: any, capacityUsd: number | null): number | null {
  if (capacityUsd == null) return null
  const used = snapshot.scope === "asset" ? num(snapshot.borrowedUsd) : num(snapshot.suppliedUsd ?? snapshot.tvlUsd)
  return (used / capacityUsd) * 100
}

function capacity(snapshot: any, capacityUsd: number | null): { pct: number | null; factor: Factor } {
  const used = capacityUsedPct(snapshot, capacityUsd)
  return {
    pct: used,
    factor:
      used == null
        ? factor("capacityUsed", "Capacity used", null, null)
        : factor("capacityUsed", "Capacity used", up(used, THRESHOLDS.capacityUsed), pctShort(used)),
  }
}

function keepers(slug: string): Factor {
  const active = 2 + Math.floor(unit(slug, "keepers") * 3)
  return factor("keeperCoverage", "Keeper coverage", down(active, THRESHOLDS.keeperCoverage), String(active))
}

/**
 * The recorded deficit behind a market (N6), from the one table Umbrella reads (`hub-deficits`): a Hub market shows its
 * asset's whole deficit, a Spoke asset its share of it by what it borrowed (`hubBorrowedUsd`, from the ledger), so the
 * Spokes' rows add up to the Hub's. A collateral pool reports none.
 */
function deficit(snapshot?: any): Factor {
  const hub = sandboxHubDeficitUsd(snapshot?.scope === "lend" ? snapshot.slug : snapshot?.symbol)
  const share =
    snapshot?.scope === "lend"
      ? 1
      : num(snapshot?.hubBorrowedUsd) > 0
        ? Math.min(1, num(snapshot?.borrowedUsd) / num(snapshot.hubBorrowedUsd))
        : 0
  const label = snapshot ? sandboxDeficitLabel(hub * share) : null
  return label
    ? factor("reportedDeficit", "Reported deficit", "low", label)
    : factor("reportedDeficit", "Reported deficit", "low", "None", { translateValue: true })
}

/** The market's one fee APR (24h): the figure the Borrow table and the Trending cards show. */
export function sandboxFeeApr24hPct(snapshot: any): number {
  return num(snapshot.supplyApyPct)
}

/**
 * The venue pool's TVL: the pool whose 24h swap fees, annualized, earn the market's fee APR. The pledged LP is a
 * share of that pool, so the TVL never reads below Total Pledged.
 */
export function sandboxPoolTvlUsd(snapshot: any): number {
  const pledged = num(snapshot.suppliedUsd ?? snapshot.tvlUsd)
  const fees = num(snapshot.feesUsd)
  const apr = sandboxFeeApr24hPct(snapshot)
  const fromFees = fees > 0 && apr > 0 ? (fees * 365) / (apr / 100) : 0
  return Math.max(pledged, fromFees)
}

export function sandboxPoolFactors(snapshot: any, capacityUsd: number | null = null): Factor[] {
  const slug = String(snapshot.slug)
  const gap = (unit(slug, "gap") - 0.5) * 0.8
  const room = 6 + unit(slug, "band") * 34
  const tvl = sandboxPoolTvlUsd(snapshot)
  const debt = num(snapshot.borrowedUsd)
  const ratio = debt > 0 ? tvl / debt : 0
  return [
    premium(snapshot),
    factor("oraclePrice", "Oracle price", "low", "Live", { translateValue: true }),
    factor("poolVsOracle", "Pool vs oracle price", up(Math.abs(gap), THRESHOLDS.poolVsOracle), `${gap >= 0 ? "+" : "−"}${pctShort(Math.abs(gap))}`),
    isFullRange(slug)
      ? factor("bandPosition", "Band position", "low", "Full range", { translateValue: true })
      : factor("bandPosition", "Band position", down(room, THRESHOLDS.bandPosition), `±${pctShort(room)}`),
    debt > 0
      ? factor(
          "liquidationDepth",
          "Liquidation depth",
          down(ratio, THRESHOLDS.liquidationDepth),
          `${ratio >= 100 ? Math.round(ratio) : ratio.toFixed(1)}× (${compactUsd(tvl)})`,
        )
      : factor("liquidationDepth", "Liquidation depth", "low", "No debt", { translateValue: true }),
    debtLiquidity(snapshot),
    capacity(snapshot, capacityUsd).factor,
    keepers(slug),
    deficit(),
  ]
}

export function sandboxAssetFactors(snapshot: any, capacityUsd: number | null = null): Factor[] {
  const slug = String(snapshot.slug)
  return [premium(snapshot), debtLiquidity(snapshot), capacity(snapshot, capacityUsd).factor, keepers(slug), deficit(snapshot)]
}

export function sandboxLendFactors(snapshot: any, capacityUsd: number | null = null): Factor[] {
  return [debtLiquidity(snapshot), capacity(snapshot, capacityUsd).factor, deficit(snapshot)]
}

/** `getBorrowPoolDetail.keyStats` (webapp `PoolKeyStatsSource`). */
export function sandboxPoolKeyStats(snapshot: any, capacityUsd: number | null = null) {
  return {
    poolTvlUsd: sandboxPoolTvlUsd(snapshot),
    feeApr24hPct: sandboxFeeApr24hPct(snapshot),
    pledgedUsd: num(snapshot.suppliedUsd ?? snapshot.tvlUsd),
    borrowedUsd: num(snapshot.borrowedUsd),
    capacityUsedPct: capacityUsedPct(snapshot, capacityUsd),
    uncapped: false,
  }
}

/**
 * Adds the Risk Module rows (and a pool's Key Statistics) to a snapshot detail read. `riskParametersOf` gives the
 * market's Protocol Parameters, whose Deposit capacity the capacity figures divide by.
 */
export function withSandboxRiskModule(
  key: string,
  value: any,
  snapshotOf: (value: any) => any,
  riskParametersOf: (value: any) => any = (v) => v?.riskParameters,
): any {
  if (!value || typeof value !== "object") return value
  const snapshot = snapshotOf(value)
  if (!snapshot?.slug) return value
  const scope = snapshot.scope as string
  const capacityUsd =
    scope === "asset" ? borrowCapacityUsd(riskParametersOf(value)) : depositCapacityUsd(riskParametersOf(value))
  const factors =
    scope === "pool"
      ? sandboxPoolFactors(snapshot, capacityUsd)
      : scope === "asset"
        ? sandboxAssetFactors(snapshot, capacityUsd)
        : scope === "lend"
          ? sandboxLendFactors(snapshot, capacityUsd)
          : null
  if (!factors) return value
  if (key.startsWith("detailHydration.")) {
    return {
      ...value,
      ...(value.risk ? { risk: { ...value.risk, factors } } : {}),
      ...(scope === "pool" ? { keyStats: sandboxPoolKeyStats(snapshot, capacityUsd) } : {}),
    }
  }
  return { ...value, factors }
}
