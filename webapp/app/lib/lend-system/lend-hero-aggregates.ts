/** Lend landing hero aggregates — the same math the UI uses, so tests need no React mount. */
import { compactSuffixValue } from "@/app/lib/compact-unit"

type LendHeroMarketInput = {
  soon?: boolean
  tvlUsd?: number
  tvl?: string
  apy: number
  utilization: number
  apyChange24h?: number
}

type LendHeroAggregates = {
  totalTvl: number
  weightedApy: number
  weightedUtilization: number
  activeMarkets: number
  weightedChange24h: number
}

function parseMarketUsd(value: string) {
  const normalized = value.trim().replace(/[$,]/g, "")
  const suffix = /(Cr|[A-Za-z])$/.exec(normalized)?.[1]
  const numericPortion = suffix ? normalized.slice(0, -suffix.length) : normalized
  const amount = Number.parseFloat(numericPortion)
  if (!Number.isFinite(amount)) return 0
  return amount * compactSuffixValue(suffix === "Cr" ? suffix : suffix?.toUpperCase())
}

export function aggregateLendHeroFromMarkets(markets: ReadonlyArray<LendHeroMarketInput>): LendHeroAggregates {
  const activeMarkets = markets.filter((market) => !market.soon)
  const marketValues = activeMarkets.map((market) => ({
    ...market,
    tvlUsd: market.tvlUsd ?? parseMarketUsd(market.tvl ?? "0"),
  }))
  const totalTvl = marketValues.reduce((sum, market) => sum + market.tvlUsd, 0)
  const weightedApy =
    totalTvl > 0 ? marketValues.reduce((sum, market) => sum + market.apy * market.tvlUsd, 0) / totalTvl : 0
  const weightedUtilization =
    totalTvl > 0 ? marketValues.reduce((sum, market) => sum + market.utilization * market.tvlUsd, 0) / totalTvl : 0
  const weightedChange24h =
    totalTvl > 0
      ? marketValues.reduce((sum, market) => sum + (market.apyChange24h ?? 0) * market.tvlUsd, 0) / totalTvl
      : 0

  return {
    totalTvl,
    weightedApy,
    weightedUtilization,
    activeMarkets: activeMarkets.length,
    weightedChange24h,
  }
}
