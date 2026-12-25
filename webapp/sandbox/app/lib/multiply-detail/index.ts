import type { ChartFeed } from "@sandbox/app/components/charts"
import {
  type AboutCard,
  type CashflowCard,
  type QuickStat,
  type RiskAssessment,
  type Series,
} from "@sandbox/app/lib/borrow-detail"
import {
  type FaqContent,
} from "@sandbox/app/lib/borrow-detail/content-model"
import { type MultiplyMarketRow } from "@sandbox/app/lib/multiply-sim"

export type MultiplyMarketHero = {
  visuals: [MultiplyTokenVisual, MultiplyTokenVisual]
  name: string
  venue: string
  subtitle: string
  feeTier?: string
  chain: string
  explorerUrl?: string
}

type MultiplyTokenVisual = {
  symbol: string
  shortLabel: string
  bgClass: string
  textClass: string
  iconUrl?: string
}

export type MultiplyMarketDetail = {
  id: string
  hero: MultiplyMarketHero
  /** Convex-backed hero chart feed (TVL). Set only by the Convex builder; the hero
   * falls back to the local feed when absent. */
  heroFeed?: ChartFeed
  supplyBorrow: {
    supplied: Series
    borrowed: Series
    utilization: Series
  }
  cashflow: CashflowCard
  transactions: MultiplyTxHistoryRow[]
  quickStats: QuickStat[]
  /** Rate / leverage params for the Market Rates section (after Key Statistics). */
  marketRates: QuickStat[]
  risk: RiskAssessment
  about: AboutCard
  faqs: FaqContent[]
  row: MultiplyMarketRow
  /**
   * Liquidation Risk KPIs — from product-siloed `multiplyLiquidationDaily`.
   * @convex-query multiply.liquidationRisk.getLiquidationRisk
   */
  liquidationRisk?: import("../detail-page/liquidation-risk").LiquidationRiskStat[]
}

export type MultiplyTxHistoryRow = {
  id: string
  at: string
  timeLabel?: string
  kind: "open" | "add" | "reduce" | "close" | "interest" | "rebalance"
  amountLabel: string
  tokenAmountLabel?: string
  tokenSymbol?: string
  tokenSymbolSecondary?: string
  counterpartyLabel?: string
  walletLabel?: string
  walletHref?: string
  txHashShort: string
}
