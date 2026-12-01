/**
 * Sandbox: the Risk Module rows (`risk.factors`) and the Borrow pool Key Statistics (`keyStats`)
 * the detail hydration reads serve on a chain, built from a market's snapshot figures.
 *
 * Labels, descriptions, value formats and Low / Moderate / High thresholds follow
 * services/convex `lib/riskModule.ts` (that module reads Convex tables, so it is not bundled here).
 * Figures the snapshot does not carry (pool TVL, band headroom, keepers, cap use) are simulated
 * deterministically per market.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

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
  collateralRiskPremium: { moderate: 200, high: 1_000 },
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
  const u = num(snapshot.utilizationPct)
  return factor("debtLiquidity", "Debt reserve utilization", up(u, THRESHOLDS.debtLiquidity), pctShort(u))
}

function capacity(slug: string): { pct: number; factor: Factor } {
  const used = 28 + unit(slug, "cap") * 46
  return { pct: used, factor: factor("capacityUsed", "Capacity used", up(used, THRESHOLDS.capacityUsed), pctShort(used)) }
}

function keepers(slug: string): Factor {
  const active = 2 + Math.floor(unit(slug, "keepers") * 3)
  return factor("keeperCoverage", "Keeper coverage", down(active, THRESHOLDS.keeperCoverage), String(active))
}

const deficit = () => factor("reportedDeficit", "Reported deficit", "low", "None", { translateValue: true })

/** The venue pool's TVL: the pledged LP is a share of the pool. */
function poolTvlUsd(snapshot: any): number {
  return num(snapshot.tvlUsd) * (2.2 + unit(snapshot.slug, "poolTvl") * 2.6)
}

export function sandboxPoolFactors(snapshot: any): Factor[] {
  const slug = String(snapshot.slug)
  const gap = (unit(slug, "gap") - 0.5) * 0.8
  const room = 6 + unit(slug, "band") * 34
  const tvl = poolTvlUsd(snapshot)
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
    capacity(slug).factor,
    keepers(slug),
    deficit(),
  ]
}

export function sandboxAssetFactors(snapshot: any): Factor[] {
  const slug = String(snapshot.slug)
  return [premium(snapshot), debtLiquidity(snapshot), capacity(slug).factor, keepers(slug), deficit()]
}

export function sandboxLendFactors(snapshot: any): Factor[] {
  return [debtLiquidity(snapshot), capacity(String(snapshot.slug)).factor, deficit()]
}

/** `getBorrowPoolDetail.keyStats` (webapp `PoolKeyStatsSource`). */
export function sandboxPoolKeyStats(snapshot: any) {
  const tvl = poolTvlUsd(snapshot)
  const fees = num(snapshot.feesUsd)
  return {
    poolTvlUsd: tvl,
    feeApr24hPct: fees > 0 && tvl > 0 ? ((fees * 365) / tvl) * 100 : num(snapshot.supplyApyPct),
    pledgedUsd: num(snapshot.suppliedUsd ?? snapshot.tvlUsd),
    borrowedUsd: num(snapshot.borrowedUsd),
    capacityUsedPct: capacity(String(snapshot.slug)).pct,
    uncapped: false,
  }
}

/** Adds the Risk Module rows (and a pool's Key Statistics) to a snapshot detail read. */
export function withSandboxRiskModule(key: string, value: any, snapshotOf: (value: any) => any): any {
  if (!value || typeof value !== "object") return value
  const snapshot = snapshotOf(value)
  if (!snapshot?.slug) return value
  const scope = snapshot.scope as string
  const factors =
    scope === "pool" ? sandboxPoolFactors(snapshot) : scope === "asset" ? sandboxAssetFactors(snapshot) : scope === "lend" ? sandboxLendFactors(snapshot) : null
  if (!factors) return value
  if (key.startsWith("detailHydration.")) {
    return {
      ...value,
      ...(value.risk ? { risk: { ...value.risk, factors } } : {}),
      ...(scope === "pool" ? { keyStats: sandboxPoolKeyStats(snapshot) } : {}),
    }
  }
  return { ...value, factors }
}
