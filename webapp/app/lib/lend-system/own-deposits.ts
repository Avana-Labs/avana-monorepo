import { formatCompactUsd } from "@/app/lib/borrow-market-rows"
import type { LendPageData } from "@/app/lib/data/providers/lend/types"
import { formatPercent } from "@/app/lib/format"
import { formatTokenQuantity } from "./read-model"

/** A deposit of the visitor's own, in its market's tokens. */
export type OwnDeposit = { marketId: string; amount: number }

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

/**
 * The Earn list with the visitor's own deposits added to their markets (Sandbox #24): the Sandbox's market totals are
 * a fixed snapshot the server reads, so a 20,000 USDC deposit moved neither the USDC row nor Hub deposits. Each
 * deposit adds to its row's Total Deposits and Available liquidity (what is borrowed stays, so utilization eases), to
 * the hero's market of the same token and to the GHO card. Borrows are left out: they come from the market's own
 * liquidity, not from a new deposit.
 */
export function withOwnDeposits(page: LendPageData, deposits: readonly OwnDeposit[]): LendPageData {
  const added = new Map<string, number>()
  for (const deposit of deposits) {
    if (!(deposit.amount > 0)) continue
    const id = deposit.marketId.toLowerCase()
    added.set(id, (added.get(id) ?? 0) + deposit.amount)
  }
  if (added.size === 0) return page

  // USD added per token, for the hero's markets (keyed by symbol) and the GHO card.
  const addedUsdBySymbol = new Map<string, number>()
  const addedByMarket = new Map<string, { tokens: number; usd: number }>()
  const assetGroups = page.assetGroups.map((group) => ({
    ...group,
    rows: group.rows.map((plain) => {
      const row = plain as Row
      const amount = row.marketId ? added.get(row.marketId.toLowerCase()) : undefined
      const tokens = row.totalDepositsTokens
      const usd = row.totalDepositsSortValue ?? row.totalDepositsValue
      if (!amount || tokens === undefined || !Number.isFinite(tokens) || !Number.isFinite(usd)) return plain
      const price = row.unitPriceUsd ?? (tokens > 0 ? usd / tokens : 0)
      if (!(price > 0)) return plain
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
