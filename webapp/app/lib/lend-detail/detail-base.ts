import { formatCompactUsd, riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import type { QuickStat, RiskAssessment } from "@/app/lib/borrow-detail"
import { formatPct } from "@/app/lib/borrow-detail/allocation"
import { buildLendFaqs } from "@/app/lib/borrow-detail/content-model"
import { EMPTY_RISK_ASSESSMENT } from "@/app/lib/detail-page/empty-risk-assessment"
import { localAssetIconOrUndefined } from "@/app/lib/local-asset-icons"
import { chainLabel } from "@/app/lib/borrow-system/market-hydration"
import type { LendMarket } from "@/app/lib/lend-system/model/types"
import { earnApyFigures } from "@/app/lib/lend-system/earn-apy"
import type { LendMarketDetail, LendTokenVisual } from "./types"

// The empty shape of a Lend detail page, built from its services/convex row. Values without a
// source are "—" or empty; `convex-detail.ts` fills what services/convex serves.

const UNAVAILABLE = "—"

function getVisual(symbol: string): LendTokenVisual {
  return {
    symbol,
    shortLabel: symbol.slice(0, 2).toUpperCase(),
    bgClass: "bg-surface-inset",
    textClass: "text-foreground",
    iconUrl: localAssetIconOrUndefined(symbol),
  }
}

export type LendDetailReference = {
  suppliedUsd: number
  borrowedUsd: number
  availableUsd: number
  utilizationPct: number
  supplyApyPct: number
  borrowAprPct: number
}

function pct(value: number | undefined, digits = 2) {
  return value !== undefined && Number.isFinite(value) ? formatPct(value, digits) : UNAVAILABLE
}

/** Lend market page shape from its market and services/convex reference values. */
export function buildLendMarketDetail(market: LendMarket, ref: LendDetailReference): LendMarketDetail {
  // The row's rate: the base Deposit APY as the headline, the green "+X%" on top (`earnApyFigures`).
  const rate = earnApyFigures(ref.supplyApyPct, market.riskPremiumApy != null ? market.riskPremiumApy * 100 : null)
  const premiumLabel = riskPremiumLabel(rate.premiumApyPct)
  const quickStats: QuickStat[] = [
    { id: "price", label: "Price", value: UNAVAILABLE },
    { id: "available", label: "Available Liquidity", value: formatCompactUsd(ref.availableUsd) },
    {
      id: "supplyApy",
      label: "Deposit APY",
      value: pct(rate.baseApyPct),
      // The Earn row's green "+X%": what borrowers' risk premiums add on top of it.
      ...(premiumLabel ? { riskPremiumLabel: premiumLabel } : {}),
    },
    {
      id: "rewardsApy",
      label: "Rewards APY",
      value: market.rewardsApy > 0 ? formatPct(market.rewardsApy * 100, 2) : UNAVAILABLE,
    },
    { id: "borrowApy", label: "Borrow APY", value: pct(ref.borrowAprPct) },
    {
      id: "reserveFactor",
      label: "Reserve Factor",
      value: market.reserveFactor > 0 ? formatPct(market.reserveFactor * 100, 0) : UNAVAILABLE,
    },
  ]
  const isStable = market.category === "stable"
  return {
    id: market.marketId,
    hero: {
      visual: getVisual(market.asset.symbol),
      name: market.asset.name,
      symbol: market.asset.symbol,
      subtitle: `${market.asset.name} (${market.asset.symbol}) is a single-asset deposit market on Avana.`,
      chain: chainLabel(market.chainId || undefined),
      category: isStable ? "stable" : "crypto",
      venue: "Avana Earn",
    },
    quickStats,
    utilizationPct: ref.utilizationPct,
    borrowAprPct: ref.borrowAprPct,
    protocolParameters: [],
    supplyBorrow: {
      supplied: { id: `${market.marketId}:sb:supplied`, label: "Deposited", points: [] },
      borrowed: { id: `${market.marketId}:sb:borrowed`, label: "Borrowed", points: [] },
      utilization: { id: `${market.marketId}:sb:utilization`, label: "Utilization", points: [] },
    },
    risk: EMPTY_RISK_ASSESSMENT,
    // The About text when the listing has none (the About card translates it).
    about: {
      description: `${market.asset.name} (${market.asset.symbol}) is a deposit market on Avana. Depositors earn interest paid by borrowers, and the rate follows how much of the asset is borrowed.`,
      stats: [],
      history: [],
    },
    faqs: buildLendFaqs(market.asset.symbol, market.asset.name),
    transactions: [],
    row: market,
  }
}

/** Keep the risk card's Supply APY metric equal to the headline quick stat. */
export function alignRiskSupplyApyMetric(risk: RiskAssessment, quickStats: QuickStat[]): RiskAssessment {
  const headline = quickStats.find((stat) => stat.id === "supplyApy")?.value
  if (!headline || !risk.metrics.some((metric) => metric.id === "supplyApy" && metric.value !== headline)) {
    return risk
  }
  return {
    ...risk,
    metrics: risk.metrics.map((metric) => (metric.id === "supplyApy" ? { ...metric, value: headline } : metric)),
  }
}

/**
 * The Risk Module's premium on an Earn page, in bps of APY, read from the market row the green "+X%" reads
 * (`earnMarketApyFigures`). services/convex prices it from the chain's own supply rate, ~0 on a fixture Hub, so Sepolia's
 * WETH read "+0.20%" beside "0 bps (0.00%)" (23 Dec QA). Unchanged when the row states no premium or the card a range.
 */
export function alignRiskPremiumYield(risk: RiskAssessment, market: LendMarket): RiskAssessment {
  if (market.riskPremiumApy == null || risk.premiumMaxBps != null) return risk
  const premiumApyPct = earnApyFigures(market.supplyApy * 100, market.riskPremiumApy * 100).premiumApyPct
  if (!Number.isFinite(premiumApyPct)) return risk
  const bps = Math.round(premiumApyPct * 100)
  if (bps === risk.premiumBps && !risk.breakdown.some((item) => item.id === "premiumYield" && item.bps !== bps)) return risk
  return {
    ...risk,
    premiumBps: bps,
    breakdown: risk.breakdown.map((item) => (item.id === "premiumYield" ? { ...item, bps } : item)),
  }
}

/**
 * Key Statistics' Deposit APY kept on the market's own base rate: a quick-stat overlay (services/convex `getQuickStats`)
 * states the rate a deposit earns, premium included, which would print the total above the green "+X%" again.
 */
export function withBaseDepositApy<T extends { id: string; value: string }>(quickStats: T[], market: LendMarket): T[] {
  const rate = earnApyFigures(market.supplyApy * 100, market.riskPremiumApy != null ? market.riskPremiumApy * 100 : null)
  if (!Number.isFinite(rate.baseApyPct)) return quickStats
  return quickStats.map((stat) => (stat.id === "supplyApy" ? { ...stat, value: pct(rate.baseApyPct) } : stat))
}
