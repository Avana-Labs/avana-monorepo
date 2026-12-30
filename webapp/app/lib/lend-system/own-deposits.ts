import { formatCompactUsd, riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import type { Series } from "@/app/lib/borrow-detail"
import { withFeedTip } from "@/app/lib/chart-feeds"
import type { LendPageData } from "@/app/lib/data/providers/lend/types"
import type { LendMarketDetail } from "@/app/lib/lend-detail/types"
import { formatPercent } from "@/app/lib/format"
import {
  alignRiskPremiumYield,
  alignRiskSupplyApyMetric,
  moveRiskHubUtilization,
  withBaseDepositApy,
} from "@/app/lib/lend-detail/detail-base"
import { earnMarketApyFigures } from "./earn-apy"
import { formatTokenQuantity, shownAvailableUsd } from "./read-model"

/** `amountUsd` states a deposit in dollars where its tokens are not read yet; the row's own price turns it into tokens. */
export type OwnDeposit = { marketId: string; amount: number; amountUsd?: number }

type Row = LendPageData["assetGroups"][number]["rows"][number] & {
  marketId?: string
  totalDepositsLabel?: string
  totalDepositsSecondaryLabel?: string
  totalDepositsSortValue?: number
  totalDepositsTokens?: number
  availableLiquidityLabel?: string
  availableLiquiditySecondaryLabel?: string
  availableLiquiditySortValue?: number
  availableLiquidityTokens?: number
  utilizationLabel?: string
  utilizationValue?: number
}

const usdLabel = (value: number) => (value > 0 && value < 0.01 ? "<$0.01" : formatCompactUsd(value))

export function ownDepositTokens(deposit: OwnDeposit, priceUsd: number | undefined): number {
  if (deposit.amountUsd === undefined) return deposit.amount
  return priceUsd && priceUsd > 0 ? deposit.amountUsd / priceUsd : 0
}

export function withOwnDeposits(page: LendPageData, deposits: readonly OwnDeposit[]): LendPageData {
  const added = new Map<string, OwnDeposit[]>()
  for (const deposit of deposits) {
    if (!(deposit.amount > 0) && !(deposit.amountUsd! > 0)) continue
    const id = deposit.marketId.toLowerCase()
    added.set(id, [...(added.get(id) ?? []), deposit])
  }
  if (added.size === 0) return page

  const addedUsdBySymbol = new Map<string, number>()
  const addedByMarket = new Map<string, { tokens: number; usd: number }>()
  const assetGroups = page.assetGroups.map((group) => ({
    ...group,
    rows: group.rows.map((plain) => {
      const row = plain as Row
      const own = row.marketId ? added.get(row.marketId.toLowerCase()) : undefined
      const tokens = row.totalDepositsTokens
      const usd = row.totalDepositsSortValue ?? row.totalDepositsValue
      if (!own || tokens === undefined || !Number.isFinite(tokens) || !Number.isFinite(usd)) return plain
      const price = row.unitPriceUsd ?? (tokens > 0 ? usd / tokens : 0)
      if (!(price > 0)) return plain
      const amount = own.reduce((sum, deposit) => sum + ownDepositTokens(deposit, price), 0)
      const addUsd = amount * price
      addedUsdBySymbol.set(row.symbol.toUpperCase(), (addedUsdBySymbol.get(row.symbol.toUpperCase()) ?? 0) + addUsd)
      addedByMarket.set(row.marketId!.toLowerCase(), { tokens: amount, usd: addUsd })
      const nextTokens = tokens + amount
      const nextUsd = usd + addUsd
      const availableTokens = (row.availableLiquidityTokens ?? 0) + amount
      const availableUsd = (row.availableLiquiditySortValue ?? row.availableLiquidityValue ?? 0) + addUsd
      const borrowedUsd = Math.max(0, usd * (row.utilizationValue ?? 0))
      const utilization = nextUsd > 0 ? borrowedUsd / nextUsd : 0
      return {
        ...row,
        totalDepositsTokens: nextTokens,
        totalDepositsLabel: formatTokenQuantity(nextTokens, row.symbol),
        totalDepositsPrimary: formatTokenQuantity(nextTokens, row.symbol),
        totalDepositsSecondaryLabel: usdLabel(nextUsd),
        totalDepositsSecondary: usdLabel(nextUsd),
        totalDepositsSortValue: nextUsd,
        totalDepositsValue: nextUsd,
        availableLiquidityTokens: availableTokens,
        availableLiquidityLabel: formatTokenQuantity(availableTokens, row.symbol),
        availableLiquidityPrimary: formatTokenQuantity(availableTokens, row.symbol),
        availableLiquiditySecondaryLabel: usdLabel(availableUsd),
        availableLiquiditySecondary: usdLabel(availableUsd),
        availableLiquiditySortValue: availableUsd,
        availableLiquidityValue: availableUsd,
        ...(row.utilizationValue !== undefined
          ? { utilizationValue: utilization, utilizationLabel: formatPercent(utilization * 100) }
          : {}),
      }
    }),
  }))
  if (addedUsdBySymbol.size === 0) return page

  const markets = page.markets.map((market) => {
    const addUsd = addedUsdBySymbol.get(market.symbol.toUpperCase())
    if (!addUsd) return market
    const tvlUsd = (market.tvlUsd ?? 0) + addUsd
    // The hero's utilization is a percent: what is borrowed stays, over the larger total.
    const utilization = tvlUsd > 0 ? (market.utilization * (market.tvlUsd ?? 0)) / tvlUsd : market.utilization
    return { ...market, tvlUsd, tvl: usdLabel(tvlUsd), utilization }
  })

  const gho = page.featuredGho
  const ghoAdded = gho ? addedByMarket.get(gho.marketId.toLowerCase()) : undefined
  const featuredGho =
    gho && ghoAdded
      ? {
          ...gho,
          suppliedUsd: gho.suppliedUsd + ghoAdded.usd,
          ...(gho.suppliedTokens !== undefined ? { suppliedTokens: gho.suppliedTokens + ghoAdded.tokens } : {}),
        }
      : gho

  return { ...page, markets, assetGroups, ...(featuredGho !== undefined ? { featuredGho } : {}) }
}

function withLatest(series: Series, value: number): Series {
  const points = series.points.length > 0 ? [...series.points.slice(0, -1), { ...series.points.at(-1)!, v: value }] : series.points
  return { ...series, points, ...(series.aggregate !== undefined ? { aggregate: value } : {}) }
}


const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value)

/** Available Liquidity at the price the page shows, as the Earn row reprices it, so the two never differ. */
export function withShownAvailableDetail(detail: LendMarketDetail, priceUsd: number | undefined): LendMarketDetail {
  const availableUsd = shownAvailableUsd(detail.row, priceUsd)
  if (!finite(availableUsd)) return detail
  return {
    ...detail,
    row: { ...detail.row, availableLiquidityUsd: availableUsd },
    quickStats: detail.quickStats.map((stat) => (stat.id === "available" ? { ...stat, value: formatCompactUsd(availableUsd) } : stat)),
  }
}

export function withOwnDepositDetail(detail: LendMarketDetail, amount: number, priceUsd: number | undefined): LendMarketDetail {
  const row = detail.row
  const price = finite(priceUsd) && priceUsd > 0 ? priceUsd : finite(row.assetPriceUsd) && row.assetPriceUsd > 0 ? row.assetPriceUsd : 0
  const suppliedBefore = finite(row.totalSuppliedUsd) ? row.totalSuppliedUsd : finite(row.totalSupplied) ? row.totalSupplied * price : NaN
  if (!(amount > 0) || !(price > 0) || !finite(suppliedBefore)) return detail
  const addUsd = amount * price
  const suppliedUsd = suppliedBefore + addUsd
  const availableBefore = finite(row.availableLiquidityUsd) ? row.availableLiquidityUsd : finite(row.availableLiquidity) ? row.availableLiquidity * price : NaN
  const availableUsd = finite(availableBefore) ? availableBefore + addUsd : NaN
  const borrowedUsd = finite(row.totalBorrowedUsd) ? row.totalBorrowedUsd : finite(row.totalBorrowed) ? row.totalBorrowed * price : NaN
  const utilizationPct = finite(borrowedUsd) && suppliedUsd > 0 ? (borrowedUsd / suppliedUsd) * 100 : detail.utilizationPct
  return {
    ...detail,
    ...(detail.heroFeed ? { heroFeed: withFeedTip(detail.heroFeed, suppliedUsd) } : {}),
    row: {
      ...row,
      totalSuppliedUsd: suppliedUsd,
      ...(finite(row.totalSupplied) ? { totalSupplied: row.totalSupplied + amount } : {}),
      ...(finite(availableUsd) ? { availableLiquidityUsd: availableUsd } : {}),
      ...(finite(row.availableLiquidity) ? { availableLiquidity: row.availableLiquidity + amount } : {}),
      utilization: utilizationPct / 100,
    },
    quickStats: finite(availableUsd)
      ? detail.quickStats.map((stat) => (stat.id === "available" ? { ...stat, value: formatCompactUsd(availableUsd) } : stat))
      : detail.quickStats,
    utilizationPct,
    risk: moveRiskHubUtilization(detail.risk, detail.utilizationPct, utilizationPct),
    supplyBorrow: {
      ...detail.supplyBorrow,
      supplied: withLatest(detail.supplyBorrow.supplied, suppliedUsd),
      utilization: withLatest(detail.supplyBorrow.utilization, utilizationPct),
    },
  }
}

/** A Lend market's rate as a session holds it (`market-hydration`): fractions, the premium's part inside `supplyApy`. */
export type LendRate = { supplyApy: number; riskPremiumApy?: number }

export function lendRatesOf(
  rows: ReadonlyArray<{ scope?: string; slug?: string; supplyApyPct?: number; riskPremiumApyPct?: number }>,
): ReadonlyMap<string, LendRate> {
  const rates = new Map<string, LendRate>()
  for (const row of rows) {
    if (row.scope !== "lend" || !row.slug || typeof row.supplyApyPct !== "number" || !Number.isFinite(row.supplyApyPct)) continue
    const premium = row.riskPremiumApyPct
    rates.set(row.slug.toLowerCase(), {
      supplyApy: row.supplyApyPct / 100,
      ...(typeof premium === "number" && Number.isFinite(premium) ? { riskPremiumApy: premium / 100 } : {}),
    })
  }
  return rates
}

/** A session's Lend markets at the given rates, keyed by market id; a market with no rate keeps its own. */
export function withLendMarketRates<M extends LendRate>(
  markets: Readonly<Record<string, M>>,
  rates: ReadonlyMap<string, LendRate>,
): Readonly<Record<string, M>> {
  if (rates.size === 0) return markets
  const next: Record<string, M> = {}
  for (const [id, market] of Object.entries(markets)) {
    const rate = rates.get(id.toLowerCase())
    if (!rate) {
      next[id] = market
      continue
    }
    const { riskPremiumApy: _own, ...rest } = market
    next[id] = {
      ...rest,
      supplyApy: rate.supplyApy,
      ...(rate.riskPremiumApy != null ? { riskPremiumApy: rate.riskPremiumApy } : {}),
    } as M
  }
  return next
}

export function withLendRates(page: LendPageData, rates: ReadonlyMap<string, LendRate>): LendPageData {
  if (rates.size === 0) return page
  const assetGroups = page.assetGroups.map((group) => ({
    ...group,
    rows: group.rows.map((plain) => {
      const row = plain as Row & { supplyApyLabel?: string; supplyApyValue?: number; riskPremiumApyPct?: number }
      const rate = row.marketId ? rates.get(row.marketId.toLowerCase()) : undefined
      if (!rate || row.supplyApyLabel?.includes("Illiquid")) return plain
      const figures = earnMarketApyFigures(rate)
      const baseApy = figures.baseApyPct / 100
      const { riskPremiumApyPct: _served, ...rest } = row
      return {
        ...rest,
        supplyApyLabel: formatPercent(baseApy * 100),
        supplyApyValue: baseApy,
        ...(rate.riskPremiumApy != null ? { riskPremiumApyPct: figures.premiumApyPct } : {}),
      }
    }),
  }))
  const gho = page.featuredGho
  const ghoRate = gho ? rates.get(gho.marketId.toLowerCase()) : undefined
  const featuredGho =
    gho && ghoRate
      ? (() => {
          const figures = earnMarketApyFigures(ghoRate)
          const { riskPremiumApyPct: _served, ...rest } = gho
          return { ...rest, supplyApyPct: figures.baseApyPct, ...(figures.premiumApyPct > 0 ? { riskPremiumApyPct: figures.premiumApyPct } : {}) }
        })()
      : gho
  return { ...page, assetGroups, ...(featuredGho !== undefined ? { featuredGho } : {}) }
}

export function withLendRateDetail(detail: LendMarketDetail, rate: LendRate | undefined): LendMarketDetail {
  if (!rate) return detail
  const row = { ...detail.row, supplyApy: rate.supplyApy, totalApy: rate.supplyApy + detail.row.rewardsApy }
  if (rate.riskPremiumApy != null) row.riskPremiumApy = rate.riskPremiumApy
  else delete row.riskPremiumApy
  const premium = riskPremiumLabel(earnMarketApyFigures(row).premiumApyPct)
  const quickStats = withBaseDepositApy(detail.quickStats, row).map((stat) => {
    if (stat.id !== "supplyApy") return stat
    const { riskPremiumLabel: _served, ...rest } = stat
    return premium ? { ...rest, riskPremiumLabel: premium } : rest
  })
  return { ...detail, row, quickStats, risk: alignRiskPremiumYield(alignRiskSupplyApyMetric(detail.risk, quickStats), row) }
}
