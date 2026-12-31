import type { HeroContract } from "@/app/lib/detail-page/hero-contract"
/** A section with no source renders its empty state. ============================================================================ Convex mapping (future persistent layer) ============================================================================ Every field below has an `@convex-source` JSDoc tag pointing at the table (and usually the specific column) it should be hydrated from once `convex/schema.ts` is wired up. */

import type { BorrowAssetVisual, BorrowPoolRow, BorrowSpokeId, BorrowableAsset } from "@/app/lib/borrow-market-rows"
import type { ChartFeed } from "@/app/components/charts"
import type { FaqContent } from "./content-model"
import type { ProtocolParameterRow } from "./protocol-parameters"

export type SpokeBorrowableRecord = BorrowableAsset & {
  baseAssetId: string
  spokeId: BorrowSpokeId
  spokeSlug: string
  spokeLabel: string
  slug: string
  contextLabel: string
  marketIds: string[]
}

export type Point = {
  t: string
  v: number
}

export type Series = {
  id: string
  label: string
  points: Point[]
  aggregate?: number
  /** Optional unit used by formatters, e.g. "$" | "%" | "ETH". */
  unit?: string
}

export type ChangeDirection = "up" | "down" | "flat"

export type DeltaStat = {
  value: number
  direction: ChangeDirection
  label: string
}

export type RiskLevel = "low" | "moderate" | "elevated" | "high"

export type RiskBreakdownItem = {
  id: string
  /** Short factor title e.g. "Oracle", "Liquidity depth", "Volatility". */
  label: string
  /** Score in bps this factor contributes to the total risk premium. */
  bps: number
  level: RiskLevel
  description: string
}

export type RiskMetric = {
  id: string
  label: string
  value: string
  points?: number
  hint?: string
}

export type RiskModuleFactorId =
  | "collateralRiskPremium"
  | "oraclePrice"
  | "poolVsOracle"
  | "bandPosition"
  | "liquidationDepth"
  | "debtLiquidity"
  | "capacityUsed"
  | "keeperCoverage"
  | "reportedDeficit"

/**
 * One row of the Risk Module section: a check Avana's contracts or Aave V4 make on the market.
 *
 * @convex-source services/convex `lib/riskModule.ts` (thresholds and sources documented there), served on the
 *   detail hydration queries as `risk.factors`.
 */
export type RiskModuleFactor = {
  id: RiskModuleFactorId
  label: string
  level: "low" | "moderate" | "high" | null
  value: string | null
  translateValue?: boolean
  description: string
  ratesBorrow?: boolean
}

export type RiskAssessment = {
  /** Total risk premium in basis points (sum of breakdown items). */
  premiumBps: number
  premiumMaxBps?: number
  premiumBasis?: "baseRate"
  level: RiskLevel
  score: number
  headline: string
  summary: string
  breakdown: RiskBreakdownItem[]
  metrics: RiskMetric[]
  /** Optional last-review date ISO string (when a committee last signed off). */
  lastReviewed?: string
  factors?: readonly RiskModuleFactor[]
}

export type TimeRangeId = "1D" | "1W" | "1M" | "3M" | "1Y" | "ALL"

export type ChartMetricId = "tvl" | "borrowed" | "utilization"

export type KeyMetricId =
  | "tvl"
  | "volume"
  | "fees"
  | "feesApr"
  | "rewards"
  | "utilization"
  | "borrowApr"
  | "incentives"
  | "depth2pct"
  | "volatility30d"
  | "impermanentLoss"
  | "oraclePremium"

export type PerfTab = "fees" | "pnl" | "composition" | "incentives"
export type PerfPeriod = "weekly" | "monthly" | "quarterly"

export type PerfTabDataset = {
  headline: string
  subLabel?: string
  series: Series
  breakdown: Array<{ label: string; value: string; delta?: DeltaStat }>
}

export type PoolDetailHero = {
  visuals: [BorrowAssetVisual, BorrowAssetVisual]
  name: string
  venue: string
  marketLabel?: string
  subtitle: string
  feeTier?: string
  chain: string
  /** Link to the source contract / external explorer. */
  explorerUrl?: string
  /** The market's pool contract from services/convex; null or absent when there is none. */
  contract?: HeroContract | null
  xUrl?: string
}

export type QuickStat = {
  id: string
  label: string
  value: string
  delta?: DeltaStat
  tooltip?: string
  progressPct?: number
  translateValue?: boolean
  riskPremiumLabel?: string
}

export type AboutCard = {
  description: string
  /** A contract row also carries its full `address` (the About card copies it; `value` is the short form). */
  stats: Array<{ label: string; value: string; href?: string; address?: string }>
  history: Array<{ date: string; title: string; description?: string }>
  news?: Array<{ title: string; description?: string; source: string; time: string }>
  governanceParameters?: {
    parameters: Array<{
      id: string
      label: string
      value: string
      status?: string
      description?: string
      href?: string
    }>
    changelog: Array<{
      id: string
      parameter: string
      previous: string
      current: string
      date: string
      at?: number
      band?: string
      source: string
      executor: string
      category?: string
      href?: string
      /** Its figures already read on the page's scale (a collateral factor as the Max LTV): a second pass keeps them. */
      onPageScale?: boolean
    }>
  }
}

export type PoolDetail = {
  id: string
  hero: PoolDetailHero
  heroMetric: {
    metricId: ChartMetricId
    valueLabel: string
    delta: DeltaStat
    series: Record<ChartMetricId, Record<TimeRangeId, Series>>
  }
  quickStats: QuickStat[]
  /** The pool page's Key Statistics grid (pool-key-stats.ts), from `getBorrowPoolDetail.keyStats`. Loop reads `quickStats`, never this. */
  keyStatistics?: QuickStat[]
  protocolParameters: ProtocolParameterRow[]
  risk: RiskAssessment
  about: AboutCard
  faqs: FaqContent[]
  transactions: TxHistoryRow[]
  row: BorrowPoolRow
  borrowableAssets?: import("./cross-market").BorrowableAssetRef[]
  /** Liquidation Risk KPIs — from product-siloed `borrowLiquidationDaily` when seeded. @convex-query borrow.liquidationRisk.getLiquidationRisk */
  liquidationRisk?: import("../detail-page/liquidation-risk").LiquidationRiskStat[]
  heroFeed?: ChartFeed
  heroBorrowedFeed?: ChartFeed
  heroUtilizationFeed?: ChartFeed
}

export type AssetChartMetricId = "price" | "supply" | "borrow" | "utilization" | "apy"

/** `visuals` is hydrated by the frontend because icon assets are a client concern. @convex-query  `allocation.getForAsset({ slug })` */
export type AllocationRow = {
  id: string
  poolName: string
  venueLabel: string
  visuals: [BorrowAssetVisual, BorrowAssetVisual]
  sharePct: number
  valueUsd: number
  utilizationPct: number
  borrowAprPct: number
  /** Collateral factor % for this pool — from product-siloed `borrowRiskParameters` when hydrated; AllocationBreakdownCard falls back to catalog if absent. */
  collateralFactorPct?: number
  /** The pool's liquidation threshold %, when its risk parameters carry it: Max LTV is min(collateral factor, this / 1.10). */
  liquidationThresholdPct?: number
  feeTier?: string
  tvlUsd?: number
}

/** `amountLabel` pre-formats `amountUsd` (sign based on `kind` is a UI concern). @convex-query  `markets.getRecentTransactions({ scope, slug, limit })` */
export type TxHistoryRow = {
  id: string
  at: string
  timeLabel?: string
  kind: "supply" | "withdraw" | "borrow" | "repay" | "liquidation" | "rewards" | "cooldown"
  amountLabel: string
  tokenAmountLabel?: string
  tokenSymbol?: string
  tokenSymbolSecondary?: string
  token0AmountLabel?: string
  token1AmountLabel?: string
  counterpartyLabel?: string
  walletLabel?: string
  walletHref?: string
  txHashShort: string
  source?: "wallet" | "seed"
}

export type AssetDetailHero = {
  visual: BorrowAssetVisual
  name: string
  symbol: string
  subtitle: string
  chain: string
  category: "stable" | "crypto"
  contractLabel?: string
  /** The asset's token contract from services/convex; null or absent when there is none. */
  contract?: HeroContract | null
  websiteUrl?: string
  xUrl?: string
}

export type AssetDetail = {
  id: string
  hero: AssetDetailHero
  heroMetric: {
    metricId: AssetChartMetricId
    valueLabel: string
    delta: DeltaStat
    series: Record<AssetChartMetricId, Record<TimeRangeId, Series>>
  }
  quickStats: QuickStat[]
  protocolParameters: ProtocolParameterRow[]
  supplyBorrow: {
    supplied: Series
    borrowed: Series
    utilization: Series
  }
  interestGenerated: Record<PerfPeriod, PerfTabDataset>
  historicalUtilization: Series
  allocation: AllocationRow[]
  risk: RiskAssessment
  about: AboutCard
  faqs: FaqContent[]
  transactions: TxHistoryRow[]
  row: SpokeBorrowableRecord
  interestRateModel?: {
    utilizationPct: number
    borrowAprPct: number
    optimalUtilizationPct: number
    slopeBelowOptimalPct: number
    slopeAboveOptimalPct: number
    baseBorrowRatePct: number
    hubLiquidityUsd?: number
  }
  heroFeed?: ChartFeed
  heroBorrowedFeed?: ChartFeed
  heroUtilizationFeed?: ChartFeed
}

export const ALL_TIME_RANGES: TimeRangeId[] = ["1D", "1W", "1M", "3M", "1Y", "ALL"]
export const ALL_CHART_METRICS: ChartMetricId[] = ["tvl", "borrowed", "utilization"]
export const ALL_KEY_METRICS: KeyMetricId[] = [
  "tvl",
  "volume",
  "fees",
  "feesApr",
  "rewards",
  "utilization",
  "borrowApr",
  "incentives",
  "depth2pct",
  "volatility30d",
  "impermanentLoss",
  "oraclePremium",
]
export const ALL_PERF_TABS: PerfTab[] = ["fees", "pnl", "composition", "incentives"]
export const ALL_PERF_PERIODS: PerfPeriod[] = ["weekly", "monthly", "quarterly"]
export const ALL_ASSET_CHART_METRICS: AssetChartMetricId[] = ["price", "supply", "borrow", "utilization", "apy"]
