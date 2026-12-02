import { getAddress, isAddress } from "viem"
import type { ChartFeed } from "@/app/components/charts"
import type { AssetDetail, PoolDetail, QuickStat } from "@/app/lib/borrow-detail"
import type { HeroContract } from "@/app/lib/detail-page/hero-contract"
import { chainName } from "@/app/lib/chains"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import { loopMarketsFromRows, type LoopBorrowData, type ServerLoopMarketDetail } from "./data"
import { resolveLoopTokenLogo } from "./token-logo"
import { formatTokenAmount } from "@/app/lib/format"
import { formatWalletLabel } from "@/app/lib/detail-page/transaction-history"
import { loopMarketToRow } from "./read-model"
import type { LoopMarket, LoopMarketCashflow, LoopMarketRow, LoopTxHistoryRow } from "./types"

type Translate = (key: string) => string

type LoopTokenVisual = {
  symbol: string
  shortLabel: string
  bgClass: string
  textClass: string
  iconUrl?: string
}

export type LoopMarketHero = {
  visuals: [LoopTokenVisual, LoopTokenVisual]
  name: string
  chain: string
  /** The DEX and its version, e.g. "Uniswap v4"; absent until the pool's Borrow row is read. */
  venue?: string
  /** The pool's fee tier, e.g. "0.30%". */
  feeTier?: string
  explorerUrl?: string
  /** The pool's LoopHook; no explorer link is published for it yet. */
  contract: HeroContract | null
}

/** Everything the Loop market detail page renders, from `loop.market` and the pool's hero series. Never simulated. */
export type LoopMarketDetail = {
  id: string
  market: LoopMarket
  hero: LoopMarketHero
  heroFeed?: ChartFeed
  heroBorrowedFeed?: ChartFeed
  heroUtilizationFeed?: ChartFeed
  cashflow: LoopMarketCashflow
  transactions: LoopTxHistoryRow[]
  /** 30-day swap-fee APR of the band (0..1), donations excluded. */
  swapFeeApr30d: number
  /** The fee configuration (StablePair or VolatilePair) as `loop.market` reports it; null when not reported. */
  feeConfig: Readonly<Record<string, string>> | null
  row: LoopMarketRow
  /** The Borrow market detail of the LP pool (pool and collateral sections); null when it cannot be read. */
  pool: PoolDetail | null
  /** The Borrow asset detail of the debt reserve (borrow sections); null when it cannot be read. */
  asset: AssetDetail | null
  /** The pool's collateral bands (the Collateral bands section). */
  bands: CollateralBand[]
}

export function visual(symbol: string): LoopTokenVisual {
  return {
    symbol,
    shortLabel: formatTokenDisplaySymbol(symbol).slice(0, 4),
    bgClass: "bg-muted",
    textClass: "text-foreground",
    iconUrl: resolveLoopTokenLogo(symbol),
  }
}

const shortHash = (hash: string) => `${hash.slice(0, 6)}…${hash.slice(-4)}`

/**
 * The pool's recent loops and unwinds over every band (the page covers the pool, like its hero, TVL and Top Loopers),
 * each in its own debt token at that token's decimals and valued at the reserve's current price (`amountUsd`). A row
 * whose debt token is unknown (stored before executions named their reserve) is left out rather than shown in the
 * page's debt token.
 */
function executionRows(docs: readonly ServerLoopMarketDetail[], market: LoopMarket): LoopTxHistoryRow[] {
  const executions = docs
    .flatMap((doc) => doc.recentExecutions)
    .filter(
      (execution, index, all) =>
        all.findIndex((other) => other.txHash === execution.txHash && other.kind === execution.kind) === index,
    )
    .sort((a, b) => b.at - a.at)
  return executions.flatMap((execution): LoopTxHistoryRow[] => {
    const own = execution.reserveId === market.debt.reserveId
    const symbol = execution.debtSymbol ?? (own ? market.debt.symbol : undefined)
    const decimals = execution.debtDecimals ?? (own ? market.debt.decimals : undefined)
    if (symbol === undefined || decimals === undefined) return []
    const units = execution.kind === "loop" ? execution.borrowed : execution.repaid
    const tokenAmountLabel = formatTokenAmount(Number(units) / 10 ** decimals)
    return [
      {
        id: `${execution.txHash}:${execution.kind}`,
        at: new Date(execution.at).toISOString(),
        kind: execution.kind,
        amountLabel: `${tokenAmountLabel} ${symbol}`,
        // The USD column reads `amountUsd` (the server's price), so no price is applied here.
        ...(execution.amountUsd != null && Number.isFinite(execution.amountUsd) ? { amountUsd: execution.amountUsd } : {}),
        tokenAmountLabel,
        tokenSymbol: symbol,
        ...(execution.wallet ? { walletLabel: formatWalletLabel(execution.wallet) } : {}),
        txHashShort: shortHash(execution.txHash),
        txHash: execution.txHash,
      },
    ]
  })
}

/**
 * One Loop market's page: the LP market's `loop.market` (hook, fee policy, swap fees without donations, donations,
 * executions) for the chosen debt token, joined with the Borrow pool detail and the debt asset's Borrow detail.
 * Null when the debt symbol is not one of the pool's borrowable tokens.
 */
export function buildLoopMarketDetail(
  docs: ServerLoopMarketDetail | readonly ServerLoopMarketDetail[],
  debtSymbol: string,
  borrow: {
    pool?: PoolDetail | null
    asset?: AssetDetail | null
    /** The Borrow figures of one band market, by its slug. */
    data?: LoopBorrowData | ((slug: string) => LoopBorrowData)
    bands?: CollateralBand[]
  } = {},
): LoopMarketDetail | null {
  const bandDocs: readonly ServerLoopMarketDetail[] = Array.isArray(docs) ? docs : [docs as ServerLoopMarketDetail]
  const data = borrow.data
  const borrowFor = typeof data === "function" ? data : () => data ?? {}
  const market = loopMarketsFromRows(bandDocs, borrowFor).find(
    (entry) => entry.debt.symbol.toLowerCase() === debtSymbol.toLowerCase(),
  )
  if (!market) return null
  // The pool's own figures (swap fees, donations, fee policy) are read once, from the canonical band.
  const doc = bandDocs.find((entry) => entry.slug === market.poolSlug) ?? bandDocs[0]!
  const pool = borrow.pool ?? null
  return {
    id: market.id,
    market,
    hero: {
      visuals: [visual(market.token0.symbol), visual(market.token1.symbol)],
      name: market.pairLabel,
      chain: chainName(market.chainId) ?? "—",
      ...(pool?.hero.venue ? { venue: pool.hero.venue.split(" · ")[0]!.trim() } : {}),
      ...(pool?.hero.feeTier ? { feeTier: pool.hero.feeTier } : {}),
      contract: isAddress(market.hook) ? { address: getAddress(market.hook), explorerHref: null } : null,
    },
    ...(pool?.heroFeed ? { heroFeed: pool.heroFeed } : {}),
    ...(pool?.heroBorrowedFeed ? { heroBorrowedFeed: pool.heroBorrowedFeed } : {}),
    ...(pool?.heroUtilizationFeed ? { heroUtilizationFeed: pool.heroUtilizationFeed } : {}),
    cashflow: {
      swapFeeApr: doc.swapFeeApr30dPct / 100,
      borrowApr: market.debt.borrowApy,
      donationsUsd30d: doc.donations30dUsd,
      swapFeesUsd30d: null,
      donationsUnverified30d: doc.donatesUnverified30d,
    },
    transactions: executionRows(bandDocs, market),
    swapFeeApr30d: doc.swapFeeApr30dPct / 100,
    feeConfig: doc.feeConfig,
    row: loopMarketToRow(market),
    pool,
    asset: borrow.asset ?? null,
    bands: borrow.bands ?? [],
  }
}

/** Borrow-side stats that a Borrow pool detail carries as "—": shown with the debt asset instead. */
export const DEBT_STAT_IDS: ReadonlySet<string> = new Set(["borrowApy", "reserveFactor"])

const UNAVAILABLE = "—"

/**
 * The debt asset's stats: the Borrow asset detail's when it loaded (its unavailable rows dropped), with the borrow
 * APY, liquidity and utilization from the debt reserve when the asset detail lacks them.
 */
export function buildLoopDebtStats(
  detail: LoopMarketDetail,
  t: Translate,
  formatUsd: (usd: number) => string,
): QuickStat[] {
  const { market } = detail
  const fromAsset = (detail.asset?.quickStats ?? []).filter((stat) => stat.value !== UNAVAILABLE)
  const has = (id: string) => fromAsset.some((stat) => stat.id === id)
  const reserve: QuickStat[] = [
    ...(has("borrowApy") ? [] : [{ id: "borrowApy", label: t("Borrow APY"), value: pct(market.debt.borrowApy) }]),
    ...(market.availableLiquidityUsd != null && !has("available")
      ? [{ id: "available", label: t("Liquidity"), value: formatUsd(market.availableLiquidityUsd) }]
      : []),
    ...(market.utilizationPct != null && !has("utilization")
      ? [{ id: "utilization", label: t("Utilization"), value: `${market.utilizationPct.toFixed(2)}%` }]
      : []),
  ]
  return [...reserve, ...fromAsset]
}

/** "Stable fee (StablePair)" or "Volatile fee (VolatilePair)". */
export function loopFeeModeLabel(mode: LoopMarket["feeMode"], t: Translate) {
  return mode === "stable" ? t("Stable fee (StablePair)") : t("Volatile fee (VolatilePair)")
}

const pct = (fraction: number) => (Number.isFinite(fraction) ? `${(fraction * 100).toFixed(2)}%` : "—")

/** Key Statistics, from the market row; labels through `t()`. */
export function buildLoopQuickStats(
  detail: LoopMarketDetail,
  t: Translate,
  formatUsd: (usd: number) => string,
): QuickStat[] {
  const { market } = detail
  return [
    { id: "tvl", label: t("Loop TVL"), value: formatUsd(market.tvlUsd) },
    { id: "swapFeeApr", label: t("Swap fee APR (24h)"), value: pct(market.swapFeeApr) },
    { id: "swapFeeApr30d", label: t("Swap fee APR (30d)"), value: pct(detail.swapFeeApr30d) },
    { id: "donations24h", label: t("Donations (24h, one-off)"), value: formatUsd(market.donations24hUsd) },
  ]
}

/** Market Rates: borrow cost, leverage and the pool's fee type. */
export function buildLoopMarketRates(detail: LoopMarketDetail, t: Translate): QuickStat[] {
  const { market } = detail
  return [
    { id: "borrowApy", label: t("Borrow APY"), value: pct(market.debt.borrowApy) },
    { id: "maxLtv", label: t("Max LTV"), value: pct(market.collateralFactor) },
    { id: "maxLeverage", label: t("Max leverage"), value: `${market.maxLeverage.toFixed(2)}x` },
    { id: "netApyAtMax", label: t("Net APY at max leverage"), value: pct(market.netApyAtMax) },
    {
      id: "feeType",
      label: t("Swap fee"),
      value: loopFeeModeLabel(market.feeMode, t),
    },
  ]
}
