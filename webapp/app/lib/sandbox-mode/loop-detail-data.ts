/* eslint-disable @typescript-eslint/no-explicit-any */
import { fixedDigits, formatMultiple } from "@/app/lib/format"
import { formatMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { liquidationBonusRange } from "@sandbox/app/lib/borrow-detail/risk-parameters"
import { depositCapacityUsd, sandboxAssetFactors } from "@sandbox/app/lib/sandbox-data/risk-module"
import type { PoolDetail, RiskAssessment } from "@/app/lib/borrow-detail/types"
import { compactUnit, type CompactUnit } from "@/app/lib/compact-unit"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import type { LoopMarket, LoopTxHistoryRow } from "@/app/lib/loop-system/types"
import { SANDBOX_CUSTOM_RANGE } from "./collateral-bands"

export type SandboxParameter = { id: string; label: string; value: string; description?: string }
export type SandboxChangelog = NonNullable<PoolDetail["about"]["governanceParameters"]>["changelog"]
export type SandboxSnapshotTransaction = {
  id: string
  at: string
  kind: string
  amountLabel: string
  amountUsd?: number
  tokenAmountLabel?: string
  tokenSymbol?: string
  walletLabel?: string
  txHashShort?: string
}

const UNAVAILABLE = "—"

function unit(seed: string): number {
  let h = 0x811c9dc5
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296
}

/** A deterministic short hash from a seed (FNV-1a), for the simulated transactions the snapshot labels "sim-…". */
export function seededHash(seed: string) {
  let hash = 0x811c9dc5
  let out = ""
  for (let round = 0; out.length < 12; round += 1) {
    for (const char of `${seed}:${round}`) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0
    out += hash.toString(16).padStart(8, "0")
  }
  return `0x${out.slice(0, 4)}…${out.slice(-4)}`
}

const pct = (fraction: number, digits = 2) => `${(fraction * 100).toFixed(digits)}%`

/** Max LTV as the tables show it: min(CF, LT / 1.10), never the raw collateral factor. */
const loopMaxLtv = (market: LoopMarket) =>
  formatMaxLtvPct(market.collateralFactor * 100, market.liquidationThreshold != null ? market.liquidationThreshold * 100 : undefined)

function compactUsd(value: number): string {
  // Two decimals in K, one from M up.
  const digits = (unit: CompactUnit) => (unit.suffix === "K" ? 2 : 1)
  const unit = compactUnit(value, digits)
  if (unit) return `$${(value / unit.divisor).toFixed(digits(unit))}${unit.suffix}`
  return `$${value.toFixed(2)}`
}

/** The market's max liquidation bonus in %: 5 for Stable Loops, 7 for the rest, as the Sandbox lists them. */
function catalogMaxBonusPct(market: LoopMarket): number {
  return market.category === "stable" ? 5 : 7
}

function catalogDepositCapacityUsd(market: LoopMarket): number {
  return Math.max(25_000_000, Math.ceil((market.tvlUsd * 2.5) / 5_000_000) * 5_000_000)
}

export function catalogLoopParameters(market: LoopMarket): SandboxParameter[] {
  const deposit = catalogDepositCapacityUsd(market)
  return [
    {
      id: "collateralFactor",
      label: "Max LTV",
      value: pct(market.collateralFactor),
      description: "Maximum percentage of an asset's value that can be borrowed against.",
    },
    {
      id: "liquidationPenalty",
      label: "Liquidation bonus",
      value: liquidationBonusRange(catalogMaxBonusPct(market)),
      description:
        "The bonus a liquidator receives. A range runs from the bonus near a health factor of 1.00 up to the max bonus set by governance.",
    },
    {
      id: "depositCapacity",
      label: "Deposit capacity",
      value: compactUsd(deposit),
      description: "Maximum total deposits allowed before the cap is reached.",
    },
    {
      id: "borrowCapacity",
      label: "Borrow capacity",
      value: compactUsd(deposit * 0.4),
      description: "Maximum total borrows allowed before the cap is reached.",
    },
    {
      id: "targetHealthFactor",
      label: "Target health factor",
      value: market.minHealthFactor.toFixed(2),
      description: "The ideal health factor to restore during liquidation",
    },
    {
      id: "liquidationThreshold",
      label: "Liquidation threshold",
      value: pct(market.liquidationThreshold ?? market.collateralFactor),
      description: "Health factor begins breaking down when collateral value crosses this threshold.",
    },
  ]
}

/** The page's risk parameters: the snapshot's, with the Loop row's collateral factor and liquidation threshold (the snapshot was captured before the Sandbox catalog set the listed LTV), and any parameter the snapshot lacks or leaves unreported taken from the market's catalog values. */
export function sandboxLoopParameters(snapshot: readonly SandboxParameter[] | null | undefined, market: LoopMarket) {
  const catalog = catalogLoopParameters(market)
  const listed: Record<string, string> = {
    collateralFactor: pct(market.collateralFactor),
    ...(market.liquidationThreshold != null ? { liquidationThreshold: pct(market.liquidationThreshold) } : {}),
  }
  const reported = (value: unknown) => typeof value === "string" && value.trim() !== "" && value !== UNAVAILABLE
  const fromSnapshot = (snapshot ?? []).map((parameter) => {
    const value = listed[parameter.id] ?? (reported(parameter.value) ? parameter.value : undefined)
    const fallback = catalog.find((entry) => entry.id === parameter.id)?.value
    return { ...parameter, value: value ?? fallback ?? parameter.value }
  })
  const ids = new Set(fromSnapshot.map((parameter) => parameter.id))
  return [...fromSnapshot, ...catalog.filter((entry) => !ids.has(entry.id))]
    .filter((parameter) => reported(parameter.value))
    .map((parameter) =>
      parameter.id === "collateralFactor"
        ? { ...parameter, label: "Max LTV", value: loopMaxLtv(market) }
        : parameter.id === "liquidationThreshold"
          ? { ...parameter, label: LIQUIDATION_AT }
          : parameter,
    )
}

/** The liquidation threshold under the one name the risk metrics use too. */
const LIQUIDATION_AT = "Liquidation at"
const THRESHOLD_NAME = "Liquidation threshold"

/** A changelog entry's parameter under the page's name for it. */
const pageName = (name: string) => (name.trim().toLowerCase() === THRESHOLD_NAME.toLowerCase() ? LIQUIDATION_AT : name)

/** The max liquidation bonus (0..1) the parameters list: the top of the "2.50% – 5.00%" range. */
export function maxLiquidationBonus(parameters: readonly SandboxParameter[], market: LoopMarket): number {
  const value = parameters.find((parameter) => parameter.id === "liquidationPenalty")?.value ?? ""
  const numbers = [...value.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((match) => Number(match[1]))
  const top = numbers.length > 0 ? Math.max(...numbers) : catalogMaxBonusPct(market)
  return top / 100
}

const CHANGELOG_DATES = ["2026-11-12", "2026-09-24", "2026-08-06", "2026-06-18", "2026-04-30"]

/** The Max LTV a collateral factor (percent) gives at the market's liquidation threshold, as the parameters show it. */
const maxLtvAt = (market: LoopMarket, factorPct: number) =>
  formatMaxLtvPct(Math.max(0, factorPct), market.liquidationThreshold != null ? market.liquidationThreshold * 100 : undefined)

/** The Max LTV before the last review: the factor two points lower, as the catalog steps it. */
const previousMaxLtv = (market: LoopMarket) => maxLtvAt(market, market.collateralFactor * 100 - 2)

function catalogChangelog(parameters: readonly SandboxParameter[], market: LoopMarket): SandboxChangelog {
  const steps: Record<string, (value: string) => string> = {
    collateralFactor: () => previousMaxLtv(market),
    liquidationThreshold: (value) => pct(Math.max(0, parseFloat(value) / 100 - 0.02)),
    depositCapacity: (value) => compactUsd((parseUsd(value) ?? 0) * 0.8),
    borrowCapacity: (value) => compactUsd((parseUsd(value) ?? 0) * 0.75),
    targetHealthFactor: (value) => (parseFloat(value) + 0.05).toFixed(2),
  }
  return parameters
    .filter((parameter) => steps[parameter.id])
    .map((parameter, index) => ({
      id: `${market.poolSlug}-chg-catalog-${index}`,
      parameter: parameter.label,
      previous: steps[parameter.id]!(parameter.value),
      current: parameter.value,
      date: CHANGELOG_DATES[index % CHANGELOG_DATES.length]!,
      source: index === 0 ? "Quarterly risk review" : "Risk parameter review",
      executor: parameter.id.endsWith("Capacity") ? "Governance executor" : "Risk steward multisig",
      category: "Risk Management",
    }))
}

function parseUsd(label: string): number | null {
  const match = label.replace(/[$,\s]/g, "").match(/^(\d+(?:\.\d+)?)([KMB])?$/i)
  if (!match) return null
  const scale = { K: 1e3, M: 1e6, B: 1e9 }[(match[2] ?? "").toUpperCase() as "K" | "M" | "B"] ?? 1
  return Number(match[1]) * scale
}

export function sandboxLoopChangelog(
  changelog: SandboxChangelog | null | undefined,
  parameters: readonly SandboxParameter[],
  market: LoopMarket,
): SandboxChangelog {
  const entries = changelog ?? []
  // The factor's changes read as the Max LTV the parameters show (72%), never the raw factor (73.00%) beside it.
  const governed = parameters.map((parameter) =>
    parameter.id === "collateralFactor"
      ? { ...parameter, label: MAX_LTV, value: loopMaxLtv(market) }
      : parameter.id === "liquidationThreshold"
        ? { ...parameter, label: THRESHOLD_NAME }
        : parameter,
  )
  const named = (list: SandboxChangelog): SandboxChangelog => list.map((entry) => ({ ...entry, parameter: pageName(entry.parameter) }))
  if (entries.length === 0) return named(catalogChangelog(governed, market))
  const aligned = new Set(["collateralFactor", "liquidationThreshold"])
  const byLabel = new Map(
    governed.filter((parameter) => aligned.has(parameter.id)).map((p) => [p.label.toLowerCase(), p.value] as const),
  )
  const asMaxLtv = (value: string) => (/^\s*\d+(?:\.\d+)?\s*%\s*$/.test(value) ? maxLtvAt(market, parseFloat(value)) : value)
  const seen = new Set<string>()
  return named(
    entries.map((raw) => {
      const factor = FACTOR_NAMES.has(raw.parameter.trim().toLowerCase())
      const entry = factor ? { ...raw, parameter: MAX_LTV, previous: asMaxLtv(raw.previous), current: asMaxLtv(raw.current) } : raw
      const key = entry.parameter.toLowerCase()
      const current = byLabel.get(key)
      if (current === undefined || seen.has(key)) return entry
      seen.add(key)
      // Two factors under the threshold's limit give one Max LTV: the change reads as the catalog's step.
      return { ...entry, current, ...(factor && entry.previous === current ? { previous: previousMaxLtv(market) } : {}) }
    }),
  )
}

const MAX_LTV = "Max LTV"
const FACTOR_NAMES: ReadonlySet<string> = new Set(["collateral factor", "max ltv"])

/** The risk card: the snapshot's assessment (a summary of the market's catalog values when the snapshot has none) with the Loop row's max leverage, collateral factor and threshold, and the Risk Module rows of the market's snapshot figures, its capacity used read against the parameters' Deposit capacity. */
export function sandboxLoopRisk(
  risk: RiskAssessment | null | undefined,
  market: LoopMarket,
  snapshot: any,
  parameters: readonly SandboxParameter[],
): RiskAssessment {
  const listed: Record<string, string | undefined> = {
    leverage: formatMultiple(market.maxLeverage),
    collateralFactor: loopMaxLtv(market),
    lt: market.liquidationThreshold != null ? pct(market.liquidationThreshold, 0) : undefined,
  }
  const premiumBps = Math.round(Number(snapshot?.premiumBps ?? risk?.premiumBps ?? 0)) || 0
  const base: RiskAssessment = risk ?? {
    premiumBps,
    level: premiumBps >= 100 ? "moderate" : "low",
    score: Math.min(100, Math.round(10 + premiumBps / 3)),
    headline: `${premiumBps >= 100 ? "Moderate" : "Low"} risk · +${fixedDigits((premiumBps / 100), 2)}% premium`,
    summary: `${market.pairLabel} inherits leverage risk from the borrow leg and price-movement risk from the collateral leg.`,
    breakdown: [],
    metrics: [
      { id: "leverage", label: "Max leverage", value: listed.leverage! },
      { id: "collateralFactor", label: "Max LTV", value: listed.collateralFactor! },
      ...(listed.lt ? [{ id: "lt", label: "Liquidation at", value: listed.lt }] : []),
    ],
  }
  return {
    ...base,
    metrics: base.metrics.map((metric) => {
      const value = listed[metric.id]
      const label = metric.id === "collateralFactor" ? "Max LTV" : metric.id === "lt" ? "Liquidation at" : metric.label
      return value ? { ...metric, label, value } : metric
    }),
    ...(snapshot?.slug
      ? {
          factors: sandboxAssetFactors(
            { ...snapshot, premiumBps: base.premiumBps },
            depositCapacityUsd(parameters) ?? catalogDepositCapacityUsd(market),
          ) as RiskAssessment["factors"],
        }
      : {}),
  }
}

const LOOP_KIND: Record<string, LoopTxHistoryRow["kind"]> = {
  open: "loop",
  add: "loop",
  reduce: "deleverage",
  close: "close",
}

export function snapshotLoopTransactions(
  rows: readonly SandboxSnapshotTransaction[],
  market: LoopMarket,
): LoopTxHistoryRow[] {
  return rows.flatMap((row) => {
    const kind = LOOP_KIND[row.kind]
    if (!kind) return []
    return [
      {
        id: row.id,
        at: row.at,
        kind,
        amountLabel: row.amountLabel,
        ...(typeof row.amountUsd === "number" && Number.isFinite(row.amountUsd) ? { amountUsd: row.amountUsd } : {}),
        ...(row.tokenAmountLabel ? { tokenAmountLabel: row.tokenAmountLabel } : {}),
        tokenSymbol: row.tokenSymbol ?? market.token0.symbol,
        ...(row.walletLabel ? { walletLabel: row.walletLabel } : {}),
        txHashShort: !row.txHashShort || row.txHashShort.startsWith("sim-") ? seededHash(row.id) : row.txHashShort,
      },
    ]
  })
}

const ACTIVITY_KINDS: readonly LoopTxHistoryRow["kind"][] = [
  "loop",
  "loop",
  "deleverage",
  "loop",
  "close",
  "loop",
  "deleverage",
  "loop",
  "loop",
  "deleverage",
]

export function catalogLoopTransactions(market: LoopMarket, nowMs: number): LoopTxHistoryRow[] {
  const price = market.token0.priceUsd ?? 0
  let at = nowMs - 3_600_000
  return ACTIVITY_KINDS.map((kind, index) => {
    const seed = `${market.id}:activity:${index}`
    const amountUsd = Math.round((2_000 + unit(`${seed}:usd`) * 58_000) * 100) / 100
    const row: LoopTxHistoryRow = {
      id: `${market.id}-activity-${index}`,
      at: new Date(at).toISOString(),
      kind,
      amountLabel: compactUsd(amountUsd),
      amountUsd,
      ...(price > 0 ? { tokenAmountLabel: (amountUsd / price).toFixed(4) } : {}),
      tokenSymbol: market.token0.symbol,
      walletLabel: seededHash(`${seed}:wallet`),
      txHashShort: seededHash(seed),
    }
    at -= Math.round((2 + unit(`${seed}:gap`) * 9) * 3_600_000)
    return row
  })
}

export function sandboxLoopActivity(
  rows: readonly SandboxSnapshotTransaction[] | null | undefined,
  market: LoopMarket,
  nowMs: number,
): LoopTxHistoryRow[] {
  const fromSnapshot = snapshotLoopTransactions(rows ?? [], market)
  return fromSnapshot.length > 0 ? fromSnapshot : catalogLoopTransactions(market, nowMs)
}

const TICK_BASE = Math.log(1.0001)

/** The Sandbox pool's two band markets, as a chain lists them: Full range and a Custom range around the listing price. */
export function sandboxLoopCollateralBands(market: LoopMarket, liquidationBonus: number): CollateralBand[] {
  const p0 = market.token0.priceUsd ?? 0
  const p1 = market.token1.priceUsd ?? 0
  const price = p0 > 0 && p1 > 0 ? p0 / p1 : null
  const range = SANDBOX_CUSTOM_RANGE[market.category ?? "blue-chip"]
  const full = market.bands[0]
  const tvl = market.tvlUsd ?? 0
  const borrowed = Math.max(0, tvl - (market.availableLiquidityUsd ?? tvl))
  // Both bands carry the market's own Max LTV and liquidation threshold, the figures Key Statistics, the Loop list and the max leverage read: a Custom range 3 points lower read "Max LTV 70%" under a 73% market.
  const band = (kind: "full" | "custom", share: number, positions: number): CollateralBand => {
    const ltv = Math.max(0, market.collateralFactor)
    const bandTvl = tvl * share
    const used = Math.min(bandTvl * ltv, borrowed * share)
    const lower = kind === "custom" && price != null ? price * range.lower : null
    const upper = kind === "custom" && price != null ? price * range.upper : null
    return {
      slug: `${market.poolSlug}${kind === "custom" ? "-custom" : ""}`,
      marketId: `${market.marketId}${kind === "custom" ? "-c" : ""}`,
      kind,
      tickLower: lower != null ? Math.floor(Math.log(lower) / TICK_BASE) : (full?.tickLower ?? 0),
      tickUpper: upper != null ? Math.ceil(Math.log(upper) / TICK_BASE) : (full?.tickUpper ?? 0),
      priceLower: lower,
      priceUpper: upper,
      tvlUsd: bandTvl,
      ltv,
      liquidationThreshold: Math.max(ltv, market.liquidationThreshold ?? market.collateralFactor),
      liquidationBonus,
      capacityUsedUsd: used,
      capacityRemainingUsd: Math.max(0, bandTvl * ltv - used),
      priceInside: true,
      positions,
      status: "active",
      venueHref: null,
    }
  }
  const seed = [...market.poolSlug].reduce((sum, ch) => sum + ch.charCodeAt(0), 0)
  return [band("full", 0.38, 6 + (seed % 9)), band("custom", 0.62, 14 + (seed % 17))]
}
