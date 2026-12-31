import { fixedDigits } from "@/app/lib/format"
import { formatNumber } from "@/app/lib/currency/format"
import { bidiFigure } from "@/app/lib/currency/locale-digits"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { compactUnit } from "@/app/lib/compact-unit"
import { getActiveCurrency, getCompactNumbers, withCurrencySymbol } from "@/app/lib/currency/active-rate"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { lpTokenPriceUsd, type WeightedConstituent } from "@/app/lib/prices/lp-token-price"
import { canonicalPriceUsd } from "@/app/lib/prices/canonical"
import { compareBorrowSections } from "@/app/lib/borrow-system/section-order"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import { maxBorrowLtv } from "@/app/lib/borrow-system/borrow-limits"

export type BorrowDexId = string

export type BorrowSpokeId = string

export type BorrowAssetVisual = {
  symbol: string
  shortLabel: string
  bgClass: string
  textClass: string
  iconUrl?: string
}

export type BorrowDex = {
  id: BorrowDexId
  label: string
  tvlUsd: number
  dotClass: string
  pillBgClass: string
  pillTextClass: string
  iconUrl?: string
}

export type BorrowSpoke = {
  id: BorrowSpokeId
  dex: BorrowDexId
  label: string
  description: string
  eMode: boolean
  borrowableTokens: BorrowAssetVisual[]
  maxLtv: number
  aprApprox: number
  riskPremiumBps: number
  liquidityUsd: number
  dotClass: string
  pillBgClass: string
  pillTextClass: string
  liquidationUsdApprox: number
}

export type DexChip = {
  id: string
  label: string
  starred?: boolean
}

export type BorrowPoolEvent = {
  label: string
  tone?: "info" | "positive" | "warning" | "danger"
}

export type BorrowPoolRow = {
  id: string
  bandIds?: readonly string[]
  name: string
  venue: string
  feeTier: string
  /** The pool's hook sets its fee (a LoopHook pool), so it has no fee tier: tells it from a plain pool of the same pair. */
  loopPool?: boolean
  tvlUsd: number
  change24hPct?: number
  spoke: BorrowSpokeId
  hubId?: string
  hubLabel?: string
  spokeLabel: string
  spokeName?: string
  dexId: BorrowDexId
  dexLabel: string
  chain?: string
  ltv: number
  /** The market's liquidation threshold (%), when read: Max LTV is min(ltv, this / 1.10). */
  liquidationThresholdPct?: number
  dexes: DexChip[]
  borrowableTokens: BorrowAssetVisual[]
  aprMin: number
  aprMax: number
  availableUsd: number
  capacityFilledPct?: number
  fixture?: boolean
  riskPremiumBps: number
  visuals: [BorrowAssetVisual, BorrowAssetVisual]
  /** Full pool composition with NORMALIZED weights (fractions summing to 1), supporting 2/3/4+ tokens. */
  constituents: WeightedConstituent[]
  collateralExampleUsd: number
  trendUp: boolean
  trendValues?: number[]
  events?: BorrowPoolEvent[]
}

export function poolLpTokenPriceUsd(pool: Pick<BorrowPoolRow, "constituents">): number | null {
  const result = lpTokenPriceUsd(pool.constituents, canonicalPriceUsd)
  return result.ok ? result.priceUsd : null
}

/** Single source of truth for rendering a pool/market LTV (collateral factor) as a percent string. */
export function formatLtvPct(ltv: number): string {
  const rounded = Math.round(ltv * 10) / 10
  return `${Number.isInteger(rounded) ? rounded : fixedDigits(rounded, 1)}%`
}

/** Max LTV (%) as every table and chip shows it: the most a borrow takes before the safe health factor of 1.10 (the Max and "Borrowing power" of every form). The collateral factor itself is where liquidation starts ("Liquidation at"). */
export function maxLtvPctFromCollateralFactor(collateralFactorPct: number, liquidationThresholdPct = collateralFactorPct): number {
  return maxBorrowLtv(collateralFactorPct, liquidationThresholdPct)
}

/** A Max LTV as shown: rounded down, so it never reads above where Max stops (81.8% reads "81%", not "82%"). */
export function shownMaxLtvPct(maxLtvPct: number): number {
  return Math.floor(maxLtvPct + 1e-9)
}

/** "68%" for a 75% collateral factor. */
export function formatMaxLtvPct(collateralFactorPct: number, liquidationThresholdPct?: number): string {
  return `${shownMaxLtvPct(maxLtvPctFromCollateralFactor(collateralFactorPct, liquidationThresholdPct))}%`
}

/** A Borrow pool row's Max LTV, from its collateral factor and liquidation threshold. */
export function formatPoolMaxLtvPct(pool: Pick<BorrowPoolRow, "ltv" | "liquidationThresholdPct">): string {
  return formatMaxLtvPct(pool.ltv, pool.liquidationThresholdPct)
}

/** Markets can mix native "ETH" and wrapped "WETH" labels for the same underlying collateral asset; collapse the bare native symbol to WETH so an identical asset never reads as two different tokens. */
export function normalizeBorrowTokenSymbol(symbol: string): string {
  return symbol === "ETH" ? "WETH" : symbol
}

/** A pair as every desktop list writes it, a space each side of the slash ("WETH / USDC", "80/20 AURA / WETH": a weighted pool keeps its weights in front). */
export function formatBorrowPairLabel(pool: Pick<BorrowPoolRow, "name"> & { visuals?: readonly { symbol: string }[] }): string {
  const spaced = (name: string) =>
    name
      .split(/\s*\/\s*/)
      .map((part) => normalizeBorrowTokenSymbol(part.trim()))
      .join(" / ")
  const weighted = /^(\d+\/\d+)\s+(.+)$/.exec(pool.name)
  if (weighted) return `${weighted[1]} ${spaced(weighted[2]!)}`
  const name = pool.name.includes("/") || !pool.visuals?.length
    ? pool.name
    : pool.visuals.map(({ symbol }) => symbol).join(" / ")
  return spaced(name)
}

export type BorrowableAssetCategory = "stable" | "eth" | "btc" | "crypto"

export type BorrowableAsset = {
  id: string
  spokeId: string
  symbol: string
  name: string
  subtitle: string
  borrowApr: number
  totalBorrowedUsd: number
  utilization: number
  availableUsd: number
  hasWalletBalance: boolean
  visual: BorrowAssetVisual
  trendUp: boolean
  trendValues?: number[]
  category: BorrowableAssetCategory
  chain?: string
  contextLabel?: string
  fixture?: boolean
  /** What the collateral risk premium adds to `borrowApr` (percentage points): the row's green "+X%". */
  riskPremiumAprPct?: number
  riskPremiumRange?: PremiumApyRange | null
}

export const BORROWABLE_CATEGORIES: { id: BorrowableAssetCategory; label: string; dotClass: string }[] = [
  { id: "stable", label: "Stablecoins", dotClass: "bg-emerald-500" },
  { id: "eth", label: "ETH", dotClass: "bg-indigo-500" },
  { id: "btc", label: "BTC", dotClass: "bg-amber-500" },
  { id: "crypto", label: "Crypto", dotClass: "bg-blue-500" },
]

export type PendingMarketRow = {
  id: string
  spoke: BorrowSpokeId
  label: string
  subLabel: string
}

export function aprRangeLabel(pool: BorrowPoolRow): string {
  if (!Number.isFinite(pool.aprMin) || !Number.isFinite(pool.aprMax)) return "—"
  if (pool.aprMin === pool.aprMax) {
    return `${fixedDigits(pool.aprMin, 1)}%`
  }
  return `${fixedDigits(pool.aprMin, 1)}–${fixedDigits(pool.aprMax, 1)}%`
}

export function formatRiskPremium(bps: number): string {
  if (!Number.isFinite(bps)) return "—"
  const value = bps / 100
  return `${fixedDigits(value, 2)}% of base rate`
}

/** The small green "+0.47%" under a rate: what the collateral risk premium adds to it, in percentage points. */
export function riskPremiumLabel(addedPct: number | null | undefined): string | null {
  if (addedPct == null || !Number.isFinite(addedPct) || addedPct < 0.005) return null
  return bidiFigure(`+${fixedDigits(addedPct, 2)}%`)
}

const toCents = (pct: number) => Math.round(pct * 100) / 100

/**
 * A borrow rate as the app quotes it: an APY, compounded from the on-chain APR (`aprToApyPct`), as Loop quotes the same
 * debt's borrow cost. `premiumAprPct` is the part of `totalAprPct` the collateral risk premium adds. Each rate is rounded
 * once, to the cent shown, and the premium is the difference of the two rounded rates, so the base rate and the green
 * "+X%" add up to the total on screen (4.69% + 0.47% read as 5.15%).
 */
export function borrowApyFigures(
  totalAprPct: number,
  premiumAprPct = 0,
): { apyPct: number; baseApyPct: number; premiumApyPct: number } {
  if (!Number.isFinite(totalAprPct)) return { apyPct: Number.NaN, baseApyPct: Number.NaN, premiumApyPct: 0 }
  const premium = Number.isFinite(premiumAprPct) ? Math.max(0, premiumAprPct) : 0
  const apyPct = toCents(aprToApyPct(totalAprPct))
  const baseApyPct = toCents(aprToApyPct(totalAprPct - premium))
  return { apyPct, baseApyPct, premiumApyPct: toCents(apyPct - baseApyPct) }
}

/** A market's borrow rate as `borrowApyFigures` quotes it, from the total APR its borrowers pay (the base × (1 + the market's collateral risk, `premiumBps`)): the premium is its share of that APR, total × bps / (10,000 + bps). */
export function marketBorrowApyFigures(totalAprPct: number, premiumBps: number | null | undefined) {
  const bps = premiumBps != null && Number.isFinite(premiumBps) && premiumBps > 0 ? premiumBps : 0
  return borrowApyFigures(totalAprPct, bps > 0 ? (totalAprPct * bps) / (10_000 + bps) : 0)
}

/** The one source of a collateral's green "+X%": the APY points its risk premium (`premiumBps`, a share of the base rate) adds to a borrow at the Hub's base APR, APY(base × (1 + premium)) less APY(base), each rounded to the cent shown. */
export function collateralPremiumApyPct(baseAprPct: number, premiumBps: number): number {
  if (!Number.isFinite(baseAprPct) || !(baseAprPct > 0) || !Number.isFinite(premiumBps) || !(premiumBps > 0)) return 0
  return borrowApyFigures(baseAprPct * (1 + premiumBps / 10_000), (baseAprPct * premiumBps) / 10_000).premiumApyPct
}

export type PremiumApyRange = { minPct: number; maxPct: number }

/** Where no collateral is picked (the Borrowable list, an asset page, search, Ask AI), the premium a borrow pays depends on the collateral: the range of `collateralPremiumApyPct` across the premiums (bps) of the Spoke's collaterals, never a weighted mean nobody pays (+1.37% on the list, +1.38% on the asset page, +1.48% on the action). */
export function premiumApyRange(baseAprPct: number, premiumsBps: readonly (number | null | undefined)[]): PremiumApyRange | null {
  const figures = premiumsBps
    .filter((bps): bps is number => bps != null && Number.isFinite(bps) && bps > 0)
    .map((bps) => collateralPremiumApyPct(baseAprPct, bps))
  if (figures.length === 0) return null
  const range = { minPct: Math.min(...figures), maxPct: Math.max(...figures) }
  return range.maxPct < 0.005 ? null : range
}

export function riskPremiumRangeLabel(range: PremiumApyRange | null | undefined): string | null {
  if (!range || !Number.isFinite(range.maxPct) || range.maxPct < 0.005) return null
  if (range.maxPct - range.minPct < 0.005) return riskPremiumLabel(range.maxPct)
  return bidiFigure(`+${fixedDigits(range.minPct, 2)}–${fixedDigits(range.maxPct, 2)}%`)
}

/**
 * A collateral row's premium as one green "+X%", the figure the borrow rates carry: what its premium (`premiumBps`, a
 * share of the rate) adds to a borrow of the asset a Borrow from it opens with, at that asset's base APR. "+0.00%" for a
 * collateral that adds nothing; null with no asset to borrow.
 */
export function collateralPremiumLabel(premiumBps: number | null | undefined, baseAprPct: number | null | undefined): string | null {
  if (premiumBps == null || !Number.isFinite(premiumBps) || baseAprPct == null || !Number.isFinite(baseAprPct)) return null
  return riskPremiumLabel(collateralPremiumApyPct(baseAprPct, premiumBps)) ?? bidiFigure(`+${fixedDigits(0, 2)}%`)
}

/**
 * The asset a Borrow from a collateral row opens with, from the Borrow page's own lists: the first of its Spoke's assets
 * (in the order the Borrow action lists them) the pool lends; the cheapest of the Spoke's when the pool names none.
 */
export function collateralDefaultBorrowAsset<Asset extends Pick<BorrowableAsset, "symbol" | "borrowApr" | "riskPremiumAprPct" | "riskPremiumRange">>(
  pool: Pick<BorrowPoolRow, "borrowableTokens">,
  spokeAssets: readonly Asset[],
): Asset | undefined {
  const lent = new Set(pool.borrowableTokens.map((token) => token.symbol.toUpperCase()))
  const first = spokeAssets.find((asset) => lent.has(asset.symbol.toUpperCase()))
  if (first) return first
  return [...spokeAssets].sort((left, right) => borrowableBaseAprPct(left) - borrowableBaseAprPct(right))[0]
}

/** A Borrowable row's base APR (before any collateral's premium), as the collateral rows apply their premium to it. */
export function borrowableBaseAprPct(asset: Pick<BorrowableAsset, "borrowApr" | "riskPremiumAprPct" | "riskPremiumRange">): number {
  return asset.riskPremiumRange !== undefined ? asset.borrowApr : asset.borrowApr - (asset.riskPremiumAprPct ?? 0)
}

export function borrowablePremiumLabel(asset: Pick<BorrowableAsset, "borrowApr" | "riskPremiumAprPct" | "riskPremiumRange">): string | null {
  if (asset.riskPremiumRange !== undefined) return riskPremiumRangeLabel(asset.riskPremiumRange)
  return riskPremiumLabel(borrowApyFigures(asset.borrowApr, asset.riskPremiumAprPct).premiumApyPct)
}

/** The list then shows a placeholder, never one weighted figure: a list row cached by an older build carried a debt-weighted premium and no range, and Sepolia's first load read "+1.97%" where the asset page read "+1.83–2.20%". */
export function borrowableListPremiumLabel(asset: Pick<BorrowableAsset, "riskPremiumRange">): string | null | undefined {
  if (asset.riskPremiumRange === undefined) return undefined
  return riskPremiumRangeLabel(asset.riskPremiumRange)
}

/** A borrow rate (an on-chain APR) as the APY the app quotes, rounded to the cent shown. */
export function borrowApyPct(aprPct: number): number {
  return borrowApyFigures(aprPct).apyPct
}

export function formatCompactUsd(usdValue: number): string {
  if (!Number.isFinite(usdValue)) return "—"
  const { rate } = getActiveCurrency()
  const value = usdValue * rate
  // Compact on magnitude; the sign is reattached (outside the symbol) by withCurrencySymbol.
  const abs = Math.abs(value)
  if (!getCompactNumbers()) return formatUsdExact(usdValue)
  // Two decimals, as every compact figure on the app ("$47.82M", "$7.40M").
  const unit = compactUnit(abs, 2)
  if (unit) return withCurrencySymbol(value, `${formatNumber(abs / unit.divisor, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${unit.suffix}`)
  return formatUsdExact(usdValue)
}

export function formatUsdExact(usdValue: number): string {
  if (!Number.isFinite(usdValue)) return "—"
  const { rate, zeroDecimal } = getActiveCurrency()
  const value = usdValue * rate
  const abs = Math.abs(value)
  // One rule app-wide: every amount shows its cents ("$910.34", "$12,998.00", "$0.00"), as the action summary and the receipts do; a zero-decimal currency (JPY, KRW) shows whole units.
  const fractionDigits = zeroDecimal ? 0 : 2
  if (Number(abs.toFixed(fractionDigits)) === 0)
    return withCurrencySymbol(0, formatNumber(0, { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits }))
  return withCurrencySymbol(
    value,
    // The viewer's digits, as every other figure: "$476 553" never sat beside "$1,058,761" again (French).
    formatNumber(abs, { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits }),
  )
}

type PoolFilterOptions = {
  text?: string
  dexes?: Set<BorrowDexId>
  spokes?: Set<BorrowSpokeId>
}

export function filterPools(
  rows: BorrowPoolRow[],
  { text = "", dexes, spokes }: PoolFilterOptions = {},
): BorrowPoolRow[] {
  const needle = text.trim().toLowerCase()
  const activeDexes = dexes && dexes.size > 0 ? dexes : null
  const activeSpokes = spokes && spokes.size > 0 ? spokes : null
  return rows.filter((row) => {
    if (activeDexes && !activeDexes.has(row.dexId)) return false
    if (activeSpokes && !activeSpokes.has(row.spoke)) return false
    if (!needle) return true
    return (
      row.name.toLowerCase().includes(needle) ||
      row.venue.toLowerCase().includes(needle) ||
      row.dexes.some((dex) => dex.label.toLowerCase().includes(needle))
    )
  })
}

export type DexGroup = {
  dex: BorrowDex
  spokes: Array<{ spoke: BorrowSpoke; rows: BorrowPoolRow[] }>
}

const NEUTRAL_PILL = {
  dotClass: "bg-muted-foreground",
  pillBgClass: "bg-muted",
  pillTextClass: "text-foreground",
}

export function dexForRow(row: Pick<BorrowPoolRow, "dexId" | "dexLabel">): BorrowDex {
  return { id: row.dexId, label: row.dexLabel, tvlUsd: 0, ...NEUTRAL_PILL }
}

export function borrowSectionTitle(label: string): string {
  const name = label
    .trim()
    .replace(/^Aerodrome Concentrated\b/i, "Aerodrome Slipstream")
    .replace(/\b(Concentrated|Slipstream|CL)\s+\d+$/i, "$1")
    .trim()
  if (!name) return label
  return /\bLPs?$/i.test(name) ? name : `${name} LPs`
}

/**
 * A CDP Spoke's name as Borrow writes it. The listing names the Spokes of the pools whose hook sets their fee after the
 * Loop product ("Uniswap v4 Loop Stable"), which says nothing on Borrow; what tells such a pool from the plain pool of
 * the same pair is its fee: "Uniswap v4 Dynamic Stable". Every surface that names such a Spoke reads it so.
 */
export const borrowSpokeName = (name: string): string => name.trim().replace(/\bLoop\b/, "Dynamic")

export function spokeForRow(row: Pick<BorrowPoolRow, "spoke" | "spokeLabel" | "dexId" | "ltv">): BorrowSpoke {
  return {
    id: row.spoke,
    dex: row.dexId,
    label: borrowSectionTitle(row.spokeLabel),
    description: "",
    eMode: false,
    borrowableTokens: [],
    maxLtv: row.ltv,
    aprApprox: 0,
    riskPremiumBps: 0,
    liquidityUsd: 0,
    liquidationUsdApprox: 0,
    ...NEUTRAL_PILL,
  }
}

export function groupByDex(rows: BorrowPoolRow[]): DexGroup[] {
  const groups = new Map<string, DexGroup>()
  for (const row of rows) {
    let group = groups.get(row.dexId)
    if (!group) {
      group = { dex: dexForRow(row), spokes: [] }
      groups.set(row.dexId, group)
    }
    let entry = group.spokes.find((candidate) => candidate.spoke.id === row.spoke)
    if (!entry) {
      entry = { spoke: spokeForRow(row), rows: [] }
      group.spokes.push(entry)
    }
    entry.rows.push(row)
  }
  const ordered = [...groups.values()].map((group) => ({
    ...group,
    spokes: [...group.spokes].sort((a, b) => compareBorrowSections(a.spoke.label, b.spoke.label)),
  }))
  return ordered.sort((a, b) => compareBorrowSections(a.spokes[0]!.spoke.label, b.spokes[0]!.spoke.label))
}

export function orderPoolsForDexGroups(rows: readonly BorrowPoolRow[]): BorrowPoolRow[] {
  return groupByDex([...rows]).flatMap((group) => group.spokes.flatMap((entry) => entry.rows))
}

export function aprToneClass(apr: number): string {
  if (apr < 4) return "text-success"
  if (apr < 5.5) return "text-amber-700 dark:text-amber-300"
  return "text-rose-700 dark:text-rose-300"
}

export function utilizationToneClass(utilization: number): string {
  if (utilization < 65) return "text-success"
  if (utilization < 85) return "text-amber-700 dark:text-amber-300"
  return "text-rose-700 dark:text-rose-300"
}

export function healthFactorToneClass(hf: number | null): string {
  // ∞ (no debt) stays muted here — per-row tables treat it as "not applicable" rather than a green badge. Finite values defer to the shared band scale.
  if (hf === null || !Number.isFinite(hf)) return "text-muted-foreground"
  return healthFactorBand(hf).textClass
}

export function homeVisualToBorrowVisual(visual: {
  symbol: string
  shortLabel: string
  bgClassName: string
  textClassName: string
}): BorrowAssetVisual {
  return {
    symbol: visual.symbol,
    shortLabel: visual.shortLabel,
    bgClass: visual.bgClassName,
    textClass: visual.textClassName,
    iconUrl: getTokenIconMeta(visual.symbol).iconUrl,
  }
}
