import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { resolveLoopMarketDisplayMaxLeverage } from "./leverage-limits"
import type { LoopHeroMetrics, LoopMarket, LoopMarketRow, LoopPageData, LoopTrendingSnapshot } from "./types"

export const LOOP_PAGE_SIZE = 12

const pct = (fraction: number) => `${(fraction * 100).toFixed(2)}%`

function compactUsd(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "$0"
  if (value >= 1e9) return `$${(value / 1e9).toFixed(1)}B`
  if (value >= 1e6) return `$${(value / 1e6).toFixed(1)}M`
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}K`
  return `$${value.toFixed(0)}`
}

/** The pool token that stands for the pledged NFT in icons: the one the loop does not borrow. */
export function loopCollateralIconSymbol(market: Pick<LoopMarket, "token0" | "token1" | "debt">) {
  return market.token0.address.toLowerCase() === market.debt.address.toLowerCase()
    ? market.token1.symbol
    : market.token0.symbol
}

export function loopMarketHref(market: Pick<LoopMarket, "id">) {
  return `/loop/markets/${market.id}`
}

export function loopMarketToRow(market: LoopMarket): LoopMarketRow {
  const maxLeverage = resolveLoopMarketDisplayMaxLeverage(market.maxLeverage)
  return {
    href: loopMarketHref(market),
    category: market.category ?? null,
    protocol: market.pairLabel,
    protocolIconSymbol: loopCollateralIconSymbol(market),
    token0Symbol: market.token0.symbol,
    token1Symbol: market.token1.symbol,
    fee: market.feeMode,
    asset: market.debt.symbol,
    borrowApy: pct(market.debt.borrowApy),
    swapFeeApr: pct(market.swapFeeApr),
    assetName: formatTokenDisplaySymbol(market.debt.symbol),
    kind: "Loop",
    apy: pct(market.netApyAtMax),
    apyLabel: "Net APY at max leverage",
    partnerRewards: `${maxLeverage.toFixed(2)}x`,
    ...(market.availableLiquidityUsd != null ? { points: compactUsd(market.availableLiquidityUsd) } : {}),
    collateralFactor: market.collateralFactor,
    ...(market.liquidationThreshold != null ? { liquidationThreshold: market.liquidationThreshold } : {}),
    ...(market.utilizationPct != null ? { capacityFilledPct: market.utilizationPct } : {}),
    ...(market.hubId ? { hub: market.hubId } : {}),
    ...(market.hubLabel ? { hubLabel: market.hubLabel } : {}),
    chainId: market.chainId,
  }
}

export function buildLoopTrendingSnapshots(markets: readonly LoopMarket[]): LoopTrendingSnapshot[] {
  return [...markets]
    .filter((market) => market.status === "active")
    .sort((a, b) => b.netApyAtMax - a.netApyAtMax)
    .map((market) => {
      const maxLeverage = resolveLoopMarketDisplayMaxLeverage(market.maxLeverage)
      return {
        marketId: market.id,
        label: market.pairLabel,
        href: loopMarketHref(market),
        maxLeverageLabel: `${maxLeverage.toFixed(2)}x`,
        apyLabel: pct(market.netApyAtMax),
        apyPct: market.netApyAtMax * 100,
        availableLabel: market.availableLiquidityUsd != null ? compactUsd(market.availableLiquidityUsd) : "—",
        availableUsd: market.availableLiquidityUsd ?? 0,
        collateralSymbol: market.pairLabel,
        collateralIconSymbol: loopCollateralIconSymbol(market),
        borrowSymbol: market.debt.symbol,
      }
    })
}

export function buildLoopHeroMetrics(markets: readonly LoopMarket[]): LoopHeroMetrics {
  const count = markets.length
  if (count === 0) return { totalLiquidityUsd: 0, marketCount: 0, averageMaxApy: 0, averageMaxLeverage: 0 }
  return {
    totalLiquidityUsd: markets.reduce((sum, market) => sum + (market.tvlUsd > 0 ? market.tvlUsd : 0), 0),
    marketCount: count,
    averageMaxApy: markets.reduce((sum, market) => sum + market.netApyAtMax, 0) / count,
    averageMaxLeverage:
      markets.reduce((sum, market) => sum + resolveLoopMarketDisplayMaxLeverage(market.maxLeverage), 0) / count,
  }
}

export function buildLoopPageData(markets: readonly LoopMarket[]): LoopPageData {
  return {
    markets,
    heroMetrics: buildLoopHeroMetrics(markets),
    rows: markets.map(loopMarketToRow),
    trendingSnapshots: buildLoopTrendingSnapshots(markets),
    pageSize: LOOP_PAGE_SIZE,
  }
}

export const EMPTY_LOOP_PAGE: LoopPageData = buildLoopPageData([])

/**
 * Recurring net APY on equity at a leverage: swap fees on the whole NFT minus borrow interest on the debt, over the
 * equity. Donations are one-off and never part of it.
 */
export function loopNetApy(swapFeeApr: number, borrowApr: number, leverage: number) {
  if (!Number.isFinite(leverage) || leverage < 1) return swapFeeApr
  return swapFeeApr * leverage - borrowApr * (leverage - 1)
}
