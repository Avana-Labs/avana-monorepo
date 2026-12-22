/**
 * Sandbox: one ledger for the Hub (Earn) and the Spokes (Borrow) that draw credit lines from it.
 *
 * The captured snapshot gave each Spoke's borrowable asset its own made-up figures: the Spokes together borrowed
 * $543.9M while the Hub lent $166.5M, the same GHO line ($21.3M credit line, 13.02M borrowed) repeated on nine Spokes,
 * and DAI and crvUSD were borrowable with no Earn market. Here the Hub is the source:
 * - every borrowable asset is a Hub market (DAI and crvUSD are derived from a captured stablecoin market);
 * - an asset's Spoke borrows add up to exactly what its Hub market lends (Hub supply × utilization);
 * - each Spoke keeps its own share of that (its captured share, repeated lines spread apart) and its own utilization,
 *   and the Spokes' room left never passes the Hub's available liquidity;
 * - a Hub market too small for the Spokes that borrow it is grown, at its own utilization, to lend at least
 *   `MIN_HUB_COVER` of their captured demand (GHO, WBTC, EURC);
 * - a Spoke line's credit line is its Borrow capacity, and its borrow APR is its rate model at its utilization.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { sandboxLoopCategory } from "@/app/lib/sandbox-mode/loop-markets"
import { parseUsdLabel } from "./risk-module"
import { SPOKE_RATE_MODELS } from "./spoke-rate-models"

type Row = Record<string, any>

/** A Hub market lends at least this share of the captured demand of the Spokes that borrow it. */
export const MIN_HUB_COVER = 0.3

/** Earn markets the snapshot does not hold, each derived from a captured stablecoin market. */
export const DERIVED_LEND_MARKETS: Readonly<
  Record<string, { from: string; symbol: string; name: string; fromSymbol: string; fromName: string; icon: string }>
> = {
  dai: { from: "usdc", symbol: "DAI", name: "Dai Stablecoin", fromSymbol: "USDC", fromName: "USD Coin", icon: "/asset-icons/dai.png" },
  crvusd: { from: "usdt", symbol: "crvUSD", name: "Curve USD", fromSymbol: "USDT", fromName: "Tether USD", icon: "/asset-icons/crvusd.png" },
}

/** The Hub (Earn) market a Spoke asset draws from: WETH and ETH both draw on the ETH market. */
export function hubSlugOf(symbol: unknown): string {
  const upper = String(symbol ?? "").trim().toUpperCase()
  if (upper === "WETH") return "eth"
  return upper.toLowerCase().replace(/[^a-z0-9]/g, "")
}

export type SpokeLine = {
  hubSlug: string
  suppliedUsd: number
  borrowedUsd: number
  availableUsd: number
  utilizationPct: number
  borrowAprPct: number
  /** Ledger figure over the captured one, for the series and amounts that move with it. */
  borrowedScale: number
  suppliedScale: number
  utilizationScale: number
  aprScale: number
  hubUtilizationPct: number
}

/** A Loop market's debt on its Hub asset: its own debt, as its Loop page shows it, and its room on its Loop Spoke. */
export type LoopLine = {
  hubSlug: string
  /** The Multiply market slug ("cbbtc-wbtc"). */
  marketSlug: string
  pairLabel: string
  debtSymbol: string
  spokeKey: string
  spokeName: string
  borrowedUsd: number
  availableUsd: number
}

/**
 * A Loop Spoke's line on one Hub asset. Loop markets borrow through their own Spokes, one per family, as on Sepolia
 * (Uniswap v4 Loop Stable / Blue-Chip / Smart): the line is every loop on that Spoke borrowing the asset.
 */
export type LoopSpokeLine = {
  hubSlug: string
  spokeKey: string
  spokeName: string
  pairLabels: string[]
  marketSlugs: string[]
  borrowedUsd: number
  availableUsd: number
  drawCapUsd: number
  utilizationPct: number
}

export const LOOP_SPOKE_NAMES = {
  stable: "Uniswap v4 Loop Stable",
  "blue-chip": "Uniswap v4 Loop Blue-Chip",
  smart: "Uniswap v4 Loop Smart",
} as const

export type Ledger = {
  /** Spoke asset slug → its line. */
  spokes: Map<string, SpokeLine>
  /** Multiply market slug → its Loop debt line. */
  loops: Map<string, LoopLine>
  /** Hub slug → its Loop Spokes' lines. */
  loopSpokes: Map<string, LoopSpokeLine[]>
  /** Hub (lend) slug → factor on its captured USD figures (for a derived market: on its template's). */
  hubScale: Map<string, number>
}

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

const num = (value: unknown, fallback = 0) => (typeof value === "number" && Number.isFinite(value) ? value : fallback)
const round2 = (value: number) => Math.round(value * 100) / 100

/** The borrow APR (percent) of a rate model at a utilization (percent): Aave's two-slope curve. */
export function rateAt(model: readonly [number, number, number, number] | undefined, utilizationPct: number): number | null {
  if (!model) return null
  const [base, below, optimal, above] = model
  const u = Math.max(0, Math.min(100, utilizationPct))
  const apr = u <= optimal ? base + (below * u) / optimal : base + below + (above * (u - optimal)) / Math.max(1e-9, 100 - optimal)
  return round2(apr)
}

/** A derived Earn market's row from its template's, at `scale` of its USD figures. */
function derivedRow(template: Row, slug: string, scale: number): Row {
  const spec = DERIVED_LEND_MARKETS[slug]!
  return {
    ...scaleUsdRow(template, scale),
    slug,
    symbol: spec.symbol,
    name: spec.name,
    description: `Supply ${spec.symbol} to the Avana lending market.`,
    resources: [{ href: `/hub/assets/${slug}`, label: "Open market" }],
  }
}

const USD_FIELDS = ["suppliedUsd", "borrowedUsd", "availableUsd", "tvlUsd", "feesUsd"] as const

function scaleUsdRow(row: Row, scale: number): Row {
  if (scale === 1) return row
  const out: Row = { ...row }
  for (const field of USD_FIELDS) {
    if (typeof row[field] === "number") out[field] = field === "feesUsd" ? round2(row[field] * scale) : Math.round(row[field] * scale)
  }
  return out
}

const ledgerCache = new WeakMap<readonly Row[], Ledger>()

/** The ledger of a captured market list (`markets.listMarketSnapshots`, every scope). */
export function buildLedger(rows: readonly Row[]): Ledger {
  const hit = ledgerCache.get(rows)
  if (hit) return hit
  const lend = new Map<string, Row>(rows.filter((row) => row?.scope === "lend").map((row) => [row.slug, row]))
  const spokes = new Map<string, SpokeLine>()
  const hubScale = new Map<string, number>()
  const loops = new Map<string, LoopLine>()
  const loopSpokes = new Map<string, LoopSpokeLine[]>()

  // Loop markets' debt, by the Hub asset it is drawn from (Josue, 22 Dec: cbBTC / WBTC's $3.3M was missing from the
  // WBTC Hub). The market's own figure is kept, so its Loop page and the Hub agree.
  const loopsByHub = new Map<string, { row: Row; debt: string; pair: string; family: keyof typeof LOOP_SPOKE_NAMES }[]>()
  for (const row of rows) {
    if (row?.scope !== "multiply" || !(num(row.borrowedUsd) > 0)) continue
    const record = MULTIPLY_MARKET_CATALOG.find((entry) => entry.id === row.slug)
    if (!record) continue
    const debt = record.borrowAsset.symbol
    const collateral = record.collateralAsset.symbol
    const hub = hubSlugOf(debt)
    const entry = { row, debt, pair: `${collateral} / ${debt}`, family: sandboxLoopCategory(collateral, debt) }
    loopsByHub.set(hub, [...(loopsByHub.get(hub) ?? []), entry])
  }

  const byHub = new Map<string, Row[]>()
  for (const row of rows) {
    if (row?.scope !== "asset" || typeof row.slug !== "string") continue
    const hub = hubSlugOf(row.symbol)
    byHub.set(hub, [...(byHub.get(hub) ?? []), row])
  }

  for (const [hubSlug, lines] of byHub) {
    const derived = DERIVED_LEND_MARKETS[hubSlug]
    const hub = lend.get(hubSlug) ?? (derived ? lend.get(derived.from) : undefined)
    if (!hub) continue
    // A line whose captured figures repeat an earlier one's is a copy: spread it apart, deterministically.
    const seen = new Set<string>()
    const entries = lines.map((row) => {
      const key = `${num(row.borrowedUsd)}|${num(row.suppliedUsd)}`
      const copy = seen.has(key)
      seen.add(key)
      const weight = num(row.borrowedUsd) * (copy ? 0.35 + 0.9 * unit(row.slug, "share") : 1)
      const capturedUtil = num(row.utilizationPct, 60)
      const util = Math.min(88, Math.max(40, capturedUtil + (copy ? (unit(row.slug, "util") - 0.5) * 18 : 0))) / 100
      return { row, weight, util }
    })
    const demand = entries.reduce((sum, entry) => sum + entry.weight, 0)
    if (!(demand > 0)) continue
    const hubBorrowed = num(hub.borrowedUsd)
    if (!(hubBorrowed > 0)) continue
    // A derived market is its template, sized to the Spokes' demand at the template's utilization.
    const lent = derived ? MIN_HUB_COVER * demand : Math.max(hubBorrowed, MIN_HUB_COVER * demand)
    // The Hub also lends to the Loop Spokes: their debt is added on top, so the Borrow Spokes keep their figures.
    const hubLoops = loopsByHub.get(hubSlug) ?? []
    const loopLent = hubLoops.reduce((sum, entry) => sum + num(entry.row.borrowedUsd), 0)
    const scale = (lent + loopLent) / hubBorrowed
    hubScale.set(hubSlug, scale)
    const hubAvailable = num(hub.availableUsd) * scale
    const hubUtilizationPct = num(hub.utilizationPct)

    const drafts = entries.map((entry) => {
      const borrowed = (lent * entry.weight) / demand
      return { ...entry, borrowed, available: (borrowed * (1 - entry.util)) / entry.util }
    })
    // A Loop Spoke runs at 55-85% of its draw cap, by market.
    const loopDrafts = hubLoops.map((entry) => {
      const borrowed = Math.round(num(entry.row.borrowedUsd))
      const util = 0.55 + 0.3 * unit(entry.row.slug, "loop-util")
      return { ...entry, borrowed, available: (borrowed * (1 - util)) / util }
    })
    const room =
      drafts.reduce((sum, draft) => sum + draft.available, 0) + loopDrafts.reduce((sum, draft) => sum + draft.available, 0)
    const fit = room > hubAvailable && room > 0 ? hubAvailable / room : 1
    const bySpoke = new Map<string, LoopSpokeLine>()
    for (const draft of loopDrafts) {
      const availableUsd = Math.round(draft.available * fit)
      const spokeKey = `loop-${draft.family}`
      const spokeName = LOOP_SPOKE_NAMES[draft.family]
      loops.set(draft.row.slug, {
        hubSlug,
        marketSlug: draft.row.slug,
        pairLabel: draft.pair,
        debtSymbol: draft.debt,
        spokeKey,
        spokeName,
        borrowedUsd: draft.borrowed,
        availableUsd,
      })
      const line = bySpoke.get(spokeKey) ?? {
        hubSlug,
        spokeKey,
        spokeName,
        pairLabels: [],
        marketSlugs: [],
        borrowedUsd: 0,
        availableUsd: 0,
        drawCapUsd: 0,
        utilizationPct: 0,
      }
      line.pairLabels.push(draft.pair)
      line.marketSlugs.push(draft.row.slug)
      line.borrowedUsd += draft.borrowed
      line.availableUsd += availableUsd
      line.drawCapUsd = line.borrowedUsd + line.availableUsd
      line.utilizationPct = line.drawCapUsd > 0 ? (line.borrowedUsd / line.drawCapUsd) * 100 : 0
      bySpoke.set(spokeKey, line)
    }
    if (bySpoke.size > 0) loopSpokes.set(hubSlug, [...bySpoke.values()])
    for (const draft of drafts) {
      const borrowedUsd = Math.round(draft.borrowed)
      const availableUsd = Math.round(draft.available * fit)
      const suppliedUsd = borrowedUsd + availableUsd
      const utilizationPct = suppliedUsd > 0 ? (borrowedUsd / suppliedUsd) * 100 : 0
      const capturedApr = num(draft.row.borrowAprPct)
      const borrowAprPct = rateAt(SPOKE_RATE_MODELS[draft.row.slug], utilizationPct) ?? capturedApr
      const capturedBorrowed = num(draft.row.borrowedUsd)
      const capturedSupplied = num(draft.row.suppliedUsd)
      const capturedUtil = num(draft.row.utilizationPct)
      spokes.set(draft.row.slug, {
        hubSlug,
        suppliedUsd,
        borrowedUsd,
        availableUsd,
        utilizationPct,
        borrowAprPct,
        borrowedScale: capturedBorrowed > 0 ? borrowedUsd / capturedBorrowed : 1,
        suppliedScale: capturedSupplied > 0 ? suppliedUsd / capturedSupplied : 1,
        utilizationScale: capturedUtil > 0 ? utilizationPct / capturedUtil : 1,
        aprScale: capturedApr > 0 ? borrowAprPct / capturedApr : 1,
        hubUtilizationPct,
      })
    }
  }
  const ledger = { spokes, hubScale, loops, loopSpokes }
  ledgerCache.set(rows, ledger)
  return ledger
}

/** A Spoke asset row (list row or `markets.getMarketSnapshot`) at its ledger line. */
export function ledgerAssetRow(row: Row, line: SpokeLine | undefined): Row {
  if (!line || !row) return row
  return {
    ...row,
    suppliedUsd: line.suppliedUsd,
    tvlUsd: line.suppliedUsd,
    borrowedUsd: line.borrowedUsd,
    availableUsd: line.availableUsd,
    utilizationPct: line.utilizationPct,
    borrowAprPct: line.borrowAprPct,
    hubUtilizationPct: line.hubUtilizationPct,
    ...(typeof row.feesUsd === "number" ? { feesUsd: round2(row.feesUsd * line.borrowedScale) } : {}),
  }
}

/** A Hub (lend) row at its ledger size. */
export function ledgerLendRow(row: Row, ledger: Ledger): Row {
  const scale = ledger.hubScale.get(row?.slug)
  return scale && !DERIVED_LEND_MARKETS[row.slug] ? scaleUsdRow(row, scale) : row
}

/** The captured market list, every scope, on the ledger: Spoke lines rewritten, Hub markets sized, derived ones added. */
export function ledgerListRows(rows: readonly Row[]): Row[] {
  const ledger = buildLedger(rows)
  const bySlug = new Map(rows.filter((row) => row?.scope === "lend").map((row) => [row.slug, row]))
  const out: Row[] = []
  for (const row of rows) {
    if (row?.scope === "asset") {
      out.push(ledgerAssetRow(row, ledger.spokes.get(row.slug)))
      continue
    }
    if (row?.scope !== "lend") {
      out.push(row)
      continue
    }
    out.push(ledgerLendRow(row, ledger))
    for (const [slug, spec] of Object.entries(DERIVED_LEND_MARKETS)) {
      if (spec.from !== row.slug || bySlug.has(slug)) continue
      out.push(derivedRow(row, slug, ledger.hubScale.get(slug) ?? 1))
    }
  }
  return out
}

/** A `{ points: [{ t, v }] }` series with every value times `scale` (`cap` bounds it, for a utilization). */
function scaleSeries(series: any, scale: number, digits = 0, cap = Number.POSITIVE_INFINITY): any {
  if (!series || !Array.isArray(series.points) || scale === 1) return series
  const factor = 10 ** digits
  return {
    ...series,
    points: series.points.map((point: any) =>
      typeof point?.v === "number" ? { ...point, v: Math.min(cap, Math.round(point.v * scale * factor) / factor) } : point,
    ),
  }
}

/** A supply / borrow / utilization series set (`markets.getSupplyBorrow` and its Lend twin). */
function scaleSupplyBorrow(value: any, supplied: number, borrowed: number, utilization: number): any {
  if (!value || typeof value !== "object") return value
  return {
    ...value,
    ...(value.supplied ? { supplied: scaleSeries(value.supplied, supplied) } : {}),
    ...(value.borrowed ? { borrowed: scaleSeries(value.borrowed, borrowed) } : {}),
    ...(value.utilization ? { utilization: scaleSeries(value.utilization, utilization, 2, 100) } : {}),
  }
}

function compactUsd(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1e9) return `$${(value / 1e9).toFixed(2)}B`
  if (abs >= 1e6) return `$${(value / 1e6).toFixed(2)}M`
  if (abs >= 1e3) return `$${(value / 1e3).toFixed(2)}K`
  return `$${value.toFixed(2)}`
}

/** A capacity as Protocol Parameters write it ("$460.3M"). */
function capacityLabel(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1e9) return `$${(value / 1e9).toFixed(1)}B`
  if (abs >= 1e6) return `$${(value / 1e6).toFixed(1)}M`
  if (abs >= 1e3) return `$${(value / 1e3).toFixed(1)}K`
  return `$${Math.round(value)}`
}

/** Key Statistics (`markets.getQuickStats`) from a market row. */
function quickStatsFrom(stats: any, row: Row): any {
  if (!Array.isArray(stats)) return stats
  const values: Record<string, string> = {
    supplied: compactUsd(num(row.suppliedUsd)),
    borrowed: compactUsd(num(row.borrowedUsd)),
    available: compactUsd(num(row.availableUsd)),
    utilization: `${num(row.utilizationPct).toFixed(2)}%`,
    ...(row.scope === "asset" ? { borrowApy: `${num(row.borrowAprPct).toFixed(2)}%` } : {}),
  }
  return stats.map((stat: any) => (stat?.id in values ? { ...stat, value: values[stat.id] } : stat))
}

/** A Spoke line's Protocol Parameters: its Borrow capacity is its credit line. */
function assetRiskParameters(value: any, line: SpokeLine): any {
  if (!value || !Array.isArray(value.parameters)) return value
  return {
    ...value,
    parameters: value.parameters.map((parameter: any) =>
      parameter?.id === "borrowCapacity" ? { ...parameter, value: capacityLabel(line.suppliedUsd) } : parameter,
    ),
  }
}

/** Governance Activity: the latest Borrow capacity change lands on the line's credit line. */
function assetContent(value: any, line: SpokeLine): any {
  if (!value || !Array.isArray(value.changelog)) return value
  const latest = value.changelog
    .filter((entry: any) => entry?.parameter === "Borrow capacity")
    .sort((a: any, b: any) => (a.date < b.date ? 1 : -1))[0]
  if (!latest) return value
  const parse = (label: unknown) => {
    const match = typeof label === "string" ? label.replace(/[$,\s]/g, "").match(/^(\d+(?:\.\d+)?)([KMB])?$/i) : null
    return match ? Number(match[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[(match[2] ?? "").toUpperCase() as "K"] ?? 1) : null
  }
  const current = parse(latest.current)
  const previous = parse(latest.previous)
  const ratio = current && previous ? previous / current : 0.9
  return {
    ...value,
    changelog: value.changelog.map((entry: any) =>
      entry === latest
        ? { ...entry, current: capacityLabel(line.suppliedUsd), previous: capacityLabel(line.suppliedUsd * ratio) }
        : entry,
    ),
  }
}

function assetRateModel(value: any, line: SpokeLine): any {
  if (!value || typeof value !== "object") return value
  return { ...value, utilizationPct: line.utilizationPct, borrowAprPct: line.borrowAprPct }
}

function assetAllocation(value: any, line: SpokeLine): any {
  if (!Array.isArray(value)) return value
  return value.map((entry: any) =>
    typeof entry?.valueUsd === "number" ? { ...entry, valueUsd: Math.round(entry.valueUsd * line.borrowedScale) } : entry,
  )
}

/**
 * A Spoke asset's per-market file on its ledger line. Its "Draw cap" and "Utilization" charts are this Spoke's own line
 * (the third argument, the Hub market's file, is no longer read).
 */
export function ledgerAssetFile(file: Row, line: SpokeLine | undefined): Row {
  if (!file || !line) return file
  const out: Row = { ...file }
  const snapshotKey = "markets.getMarketSnapshot"
  if (file[snapshotKey]) out[snapshotKey] = ledgerAssetRow(file[snapshotKey], line)
  const sb = (value: any) => scaleSupplyBorrow(value, line.suppliedScale, line.borrowedScale, line.utilizationScale)
  if (file["markets.getSupplyBorrow"]) out["markets.getSupplyBorrow"] = sb(file["markets.getSupplyBorrow"])
  if (file["markets.getQuickStats"]) out["markets.getQuickStats"] = quickStatsFrom(file["markets.getQuickStats"], out[snapshotKey] ?? {})
  if (file["borrow.interestRateModel.getInterestRateModel"]) {
    out["borrow.interestRateModel.getInterestRateModel"] = assetRateModel(file["borrow.interestRateModel.getInterestRateModel"], line)
  }
  if (file["borrow.riskParameters.getRiskParameters"]) {
    out["borrow.riskParameters.getRiskParameters"] = assetRiskParameters(file["borrow.riskParameters.getRiskParameters"], line)
  }
  if (file["borrow.content.getContent"]) out["borrow.content.getContent"] = assetContent(file["borrow.content.getContent"], line)
  if (file["allocation.getForAsset"]) out["allocation.getForAsset"] = assetAllocation(file["allocation.getForAsset"], line)
  const detail = file["detailHydration.getBorrowAssetDetail"]
  if (detail && typeof detail === "object") {
    out["detailHydration.getBorrowAssetDetail"] = {
      ...detail,
      ...(detail.snapshot ? { snapshot: ledgerAssetRow(detail.snapshot, line) } : {}),
      ...(detail.supplyBorrow ? { supplyBorrow: sb(detail.supplyBorrow) } : {}),
      ...(detail.interestRateModel ? { interestRateModel: assetRateModel(detail.interestRateModel, line) } : {}),
      ...(detail.riskParameters ? { riskParameters: assetRiskParameters(detail.riskParameters, line) } : {}),
      ...(detail.content ? { content: assetContent(detail.content, line) } : {}),
      ...(detail.allocation ? { allocation: assetAllocation(detail.allocation, line) } : {}),
    }
  }
  if (file.hero && typeof file.hero === "object") {
    out.hero = {
      ...file.hero,
      ...(file.hero.borrow ? { borrow: scaleSeries(file.hero.borrow, line.borrowedScale) } : {}),
      ...(file.hero.apy ? { apy: scaleSeries(file.hero.apy, line.aprScale, 2) } : {}),
      // "Draw cap" and "Utilization": this Spoke's own line from the Hub (borrowed + what it can still draw) and its
      // borrowed share of it, never the Hub's totals (Josue, 22 Dec).
      ...(file.hero.supply ? { supply: scaleSeries(file.hero.supply, line.suppliedScale) } : {}),
      ...(file.hero.utilization ? { utilization: scaleSeries(file.hero.utilization, line.utilizationScale, 2, 100) } : {}),
    }
  }
  return out
}

/** A Hub (lend) per-market file at `scale` of its USD figures. */
export function ledgerLendFile(file: Row, scale: number | undefined): Row {
  if (!file || !scale || scale === 1) return file
  const out: Row = { ...file }
  const snapshotKey = "markets.getMarketSnapshot"
  if (file[snapshotKey]) out[snapshotKey] = scaleUsdRow(file[snapshotKey], scale)
  const sb = (value: any) => scaleSupplyBorrow(value, scale, scale, 1)
  if (file["markets.getLendSupplyBorrow"]) out["markets.getLendSupplyBorrow"] = sb(file["markets.getLendSupplyBorrow"])
  if (file["markets.getQuickStats"] && out[snapshotKey]) out["markets.getQuickStats"] = quickStatsFrom(file["markets.getQuickStats"], out[snapshotKey])
  const detail = file["detailHydration.getLendDetail"]
  if (detail && typeof detail === "object") {
    out["detailHydration.getLendDetail"] = {
      ...detail,
      ...(detail.snapshot ? { snapshot: scaleUsdRow(detail.snapshot, scale) } : {}),
      ...(detail.supplyBorrow ? { supplyBorrow: sb(detail.supplyBorrow) } : {}),
      ...(detail.riskParameters?.parameters
        ? { riskParameters: { ...detail.riskParameters, parameters: detail.riskParameters.parameters.map((row: any) => scaledCapacityRow(row, out[snapshotKey] ?? detail.snapshot)) } }
        : {}),
    }
  }
  if (file.hero?.supply) out.hero = { ...file.hero, supply: scaleSeries(file.hero.supply, scale) }
  const params = file["lend.riskParameters.getRiskParameters"]
  if (params?.parameters) {
    out["lend.riskParameters.getRiskParameters"] = { ...params, parameters: params.parameters.map((row: any) => scaledCapacityRow(row, out[snapshotKey])) }
  }
  return out
}

/**
 * A Hub market sized up keeps under its caps: a Deposit or Borrow capacity its new size passes is raised to a quarter
 * above it (rounded up to $5M), the rest stay as captured. GHO read $63.8M deposited against a $25.0M cap, 255% used.
 */
function scaledCapacityRow(row: any, snapshot: any): any {
  const deposit = row?.id === "depositCapacity" || row?.id === "supplyCap"
  if (!deposit && row?.id !== "borrowCapacity" && row?.id !== "borrowCap") return row
  const usd = parseUsdLabel(row.value)
  const used = Number(deposit ? snapshot?.suppliedUsd : snapshot?.borrowedUsd)
  if (usd == null || !Number.isFinite(used) || used <= usd * 0.75) return row
  const next = Math.ceil(used / 0.75 / 5e6) * 5e6
  const value = next >= 1e9 ? `$${(next / 1e9).toFixed(1)}B` : `$${(next / 1e6).toFixed(1)}M`
  return { ...row, value }
}

/** Every 0x hex string and Convex-style id of a template, turned so a derived market never shares its template's. */
function turnIds(text: string, salt: string): string {
  const shift = 1 + Math.floor(unit(salt, "ids") * 14)
  const hex = "0123456789abcdef"
  const turnHex = (body: string) =>
    body.replace(/[0-9a-fA-F]/g, (ch) => {
      const lower = ch.toLowerCase()
      const next = hex[(hex.indexOf(lower) + shift) % 16]!
      return ch === lower ? next : next.toUpperCase()
    })
  return text
    .replace(/0x([0-9a-fA-F]{4,})/g, (_, body: string) => `0x${turnHex(body)}`)
    // A short address label's tail ("0x730D...F60E").
    .replace(/(\.\.\.|…)([0-9a-fA-F]{4})\b/g, (_, dots: string, body: string) => `${dots}${turnHex(body)}`)
    .replace(/\bk1([0-9a-z]{28,})/g, (_, body: string) => `k1${body.split("").reverse().join("")}`)
}

/** A derived Earn market's per-market file: its template's, renamed and sized (`scale`). */
export function derivedLendFile(template: Row, slug: string, scale: number): Row {
  const spec = DERIVED_LEND_MARKETS[slug]
  if (!spec || !template) return template
  const fromSlug = spec.from
  const renamed = JSON.parse(
    turnIds(
      JSON.stringify(template)
        .replaceAll(spec.fromName, spec.name)
        .replaceAll(spec.fromSymbol, spec.symbol)
        .replace(new RegExp(`\\b${fromSlug}\\b`, "g"), slug)
        .replaceAll(`/asset-icons/${slug}.svg`, spec.icon),
      slug,
    ),
  )
  return ledgerLendFile(renamed, scale)
}
