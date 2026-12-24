import { getAddress, isAddress } from "viem"
import type { ChartFeed } from "@/app/components/charts"
import type { AssetDetail, PoolDetail, QuickStat } from "@/app/lib/borrow-detail"
import type { HeroContract } from "@/app/lib/detail-page/hero-contract"
import { chainName } from "@/app/lib/chains"
import { withPledgedTip } from "@/app/lib/chart-feeds"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import { loopMarketsFromRows, type LoopBorrowData, type ServerLoopMarketDetail } from "./data"
import { resolveLoopTokenLogo } from "./token-logo"
import { formatTokenAmount, fixedDigits, formatMultiple } from "@/app/lib/format"
import { formatNumber } from "@/app/lib/currency/format"
import { formatLtvPct, riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { formatWalletLabel } from "@/app/lib/detail-page/transaction-history"
import { loopMarketToRow } from "./read-model"
import { loopQuotedLeverage } from "./leverage-limits"
import type { LoopMarket, LoopMarketCashflow, LoopMarketRow, LoopTxHistoryRow } from "./types"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"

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

/** The Loop Spoke a Loop market borrows through: its name, draw cap on the debt asset and utilization (borrowed ÷ draw cap). */
export type LoopDebtSpoke = {
  name: string
  /** This market's own debt: the chart's Borrowed tab ends on it. */
  marketBorrowedUsd?: number
  /** Every loop on the Spoke: what its utilization is worked out from. */
  borrowedUsd: number
  drawCapUsd: number
  utilizationPct: number
  /** The loop markets that share this Spoke's draw cap. */
  loopMarkets?: readonly string[]
}

/** Everything the Loop market detail page renders, from `loop.market` and the pool's hero series. Never simulated. */
export type LoopMarketDetail = {
  id: string
  market: LoopMarket
  hero: LoopMarketHero
  heroFeed?: ChartFeed
  heroBorrowedFeed?: ChartFeed
  heroUtilizationFeed?: ChartFeed
  /** Its Loop Spoke's draw cap on the debt asset over time (shared by the loops on that Spoke). */
  heroDrawCapFeed?: ChartFeed
  /** Its Loop Spoke's utilization over time: borrowed ÷ draw cap. */
  heroSpokeUtilizationFeed?: ChartFeed
  /** The Loop Spoke the debt is drawn through, its figures now; null when not read. */
  debtSpoke?: LoopDebtSpoke | null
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
  const swapFeeApr30d = market.fixture ? market.swapFeeApr : aprToApyPct(doc.swapFeeApr30dPct) / 100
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
    // Deposited ends at the market's figure now, the one Key Statistics and the Loop list print; the chart's last sample
    // lags it. The history stays.
    ...(pool?.heroFeed ? { heroFeed: withPledgedTip({ heroFeed: pool.heroFeed }, market.tvlUsd).heroFeed } : {}),
    ...(pool?.heroBorrowedFeed ? { heroBorrowedFeed: pool.heroBorrowedFeed } : {}),
    ...(pool?.heroUtilizationFeed ? { heroUtilizationFeed: pool.heroUtilizationFeed } : {}),
    // The debt side: the debt asset on this market's own Loop Spoke, whose page series are that Spoke's draw cap and
    // utilization (Josue, 22 Dec).
    ...(borrow.asset?.heroFeed ? { heroDrawCapFeed: borrow.asset.heroFeed } : {}),
    ...(borrow.asset?.heroUtilizationFeed ? { heroSpokeUtilizationFeed: borrow.asset.heroUtilizationFeed } : {}),
    debtSpoke: borrow.asset ? loopDebtSpokeFromAsset(borrow.asset, pool?.heroBorrowedFeed) : null,
    cashflow: {
      swapFeeApr: swapFeeApr30d,
      borrowApr: market.debt.borrowApy,
      donationsUsd30d: doc.donations30dUsd,
      swapFeesUsd30d: null,
      donationsUnverified30d: doc.donatesUnverified30d,
    },
    transactions: executionRows(bandDocs, market),
    swapFeeApr30d,
    feeConfig: doc.feeConfig,
    row: loopMarketToRow(market),
    pool,
    asset: borrow.asset ?? null,
    bands: borrow.bands ?? [],
  }
}

/**
 * A Loop debt's borrow APY (0..1, the Hub's APR × (1 + `riskPremiumBps`), compounded) as the app shows a Borrow APY: the
 * base rate, as the asset page and the Borrowable list show it, and the green "+X%" the market's premium adds, so the
 * two add up to the rate the loop pays (22 Dec QA: the page read GHO's 6.32% total beside the asset page's 5.02%).
 */
export function loopBorrowApyParts(
  borrowApy: number,
  riskPremiumBps: number | undefined,
): { baseApy: number; premiumLabel: string | null } {
  if (!(riskPremiumBps != null && riskPremiumBps > 0) || !(borrowApy > 0)) return { baseApy: borrowApy, premiumLabel: null }
  const baseApy = Math.expm1(Math.log1p(borrowApy) / (1 + riskPremiumBps / 10_000))
  const toCents = (fraction: number) => Math.round(fraction * 10_000) / 100
  return { baseApy, premiumLabel: riskPremiumLabel(toCents(borrowApy) - toCents(baseApy)) }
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
  // The debt's Borrow APY is always this market's own: the base rate, with the green "+X%" this market's collateral
  // risk adds under it (the asset's own row, the Hub's rate, carried no "+X%").
  const fromAsset = (detail.asset?.quickStats ?? []).filter((stat) => stat.value !== UNAVAILABLE && stat.id !== "borrowApy")
  const has = (id: string) => fromAsset.some((stat) => stat.id === id)
  const rate = loopBorrowApyParts(market.debt.borrowApy, market.debt.riskPremiumBps)
  const reserve: QuickStat[] = [
    {
      id: "borrowApy",
      label: t("Borrow APY"),
      value: pct(rate.baseApy),
      ...(rate.premiumLabel ? { riskPremiumLabel: rate.premiumLabel } : {}),
    },
    ...(market.availableLiquidityUsd != null && !has("available")
      ? [{ id: "available", label: t("Liquidity"), value: formatUsd(market.availableLiquidityUsd) }]
      : []),
    ...(market.utilizationPct != null && !has("utilization")
      ? [{ id: "utilization", label: t("Utilization"), value: `${fixedDigits(market.utilizationPct, 2)}%` }]
      : []),
  ]
  // The debt is drawn through this market's Loop Spoke (Josue, 22 Dec): the figures of its row in the Hub asset's Spoke
  // distribution take the place of the reserve's own liquidity and utilization.
  const spoke = detail.debtSpoke
  if (spoke) {
    // N1: this market's own debt first (its chart's Borrowed tab ends on it), then the Spoke's figures, each named as
    // the Spoke's so they reconcile: Spoke borrowed ÷ Draw cap = Utilization, Draw cap − Spoke borrowed = Available.
    const spokeStats: QuickStat[] = [
      ...(spoke.marketBorrowedUsd != null
        ? [
            {
              id: "marketBorrowed",
              label: t("Borrowed"),
              value: formatUsd(spoke.marketBorrowedUsd),
              tooltip: "What this market borrowed from the Hub.",
            },
          ]
        : []),
      {
        id: "spokeBorrowed",
        label: t("Spoke borrowed"),
        value: formatUsd(spoke.borrowedUsd),
        tooltip: "What the loops on this market's Loop Spoke borrowed from the Hub.",
      },
      {
        id: "drawCap",
        label: t("Draw cap"),
        value: formatUsd(spoke.drawCapUsd),
        tooltip:
          "What the Hub lets this market's Loop Spoke borrow: its borrowed plus what it can still draw now. The loops on that Spoke share it.",
      },
      {
        id: "utilization",
        label: t("Utilization"),
        value: `${fixedDigits(spoke.utilizationPct, 2)}%`,
        tooltip: "This Spoke's borrowed ÷ its draw cap.",
      },
      {
        id: "spokeAvailable",
        label: t("Available"),
        value: formatUsd(Math.max(0, spoke.drawCapUsd - spoke.borrowedUsd)),
        tooltip: "What this market's Loop Spoke can still draw: its draw cap minus its borrowed.",
      },
    ]
    const rest = [...reserve, ...fromAsset].filter(
      (stat) => !["available", "utilization", "totalBorrowed", "supplied", "totalSupplied"].includes(stat.id),
    )
    return [...spokeStats, ...rest]
  }
  // The reserve's liquidity is the Hub's, for this one asset: one name and an explanation, so it never reads as the
  // pool block's "Available to borrow".
  return [...reserve, ...fromAsset].map((stat) =>
    stat.id === "available"
      ? { ...stat, label: t("Liquidity"), tooltip: "How much of this asset the Hub can lend right now." }
      : stat,
  )
}

/**
 * The pool's base swap fee from the hook's configuration (a fraction): StablePair's optimal fee, or one side of
 * VolatilePair's resting spread. Null when `loop.market` does not report it.
 */
export function loopBaseFee(
  mode: LoopMarket["feeMode"],
  feeConfig: Readonly<Record<string, string>> | null | undefined,
): number | null {
  const raw = mode === "stable" ? feeConfig?.optimalFeeE6 : feeConfig?.restingSpreadE6
  const e6 = raw == null ? Number.NaN : Number(raw)
  if (!Number.isFinite(e6) || e6 <= 0) return null
  return (mode === "stable" ? e6 : e6 / 2) / 1e6
}

/** "Stable fee 0.01%" or "Volatile fee 0.30%"; the mode alone when the fee is not reported. */
export function loopFeeModeLabel(
  mode: LoopMarket["feeMode"],
  t: Translate,
  feeConfig?: Readonly<Record<string, string>> | null,
) {
  const fee = loopBaseFee(mode, feeConfig)
  if (fee == null) return mode === "stable" ? t("Stable fee") : t("Volatile fee")
  const shown = `${formatNumber(fee * 100, { minimumFractionDigits: 2, maximumFractionDigits: 4 })}%`
  return (mode === "stable" ? t("Stable fee {fee}") : t("Volatile fee {fee}")).replace("{fee}", shown)
}

const pct = (fraction: number) => (Number.isFinite(fraction) ? `${fixedDigits((fraction * 100), 2)}%` : "—")

/** The Loop group of Key Statistics: the market's size and fee APRs, from the market row; labels through `t()`. */
export function buildLoopQuickStats(
  detail: LoopMarketDetail,
  t: Translate,
  formatUsd: (usd: number) => string,
): QuickStat[] {
  const { market } = detail
  return [
    // The Lend pages' name for the same figure (their hero and table): the value deposited in this market (L10).
    { id: "tvl", label: t("Total Deposits"), value: formatUsd(market.tvlUsd) },
    // "Fee APR": the one name of the LP fee APR on Borrow, Lend and Loop pages; the window is in the label. The 24 h
    // figure is the one the Loop table and Net APY quote.
    { id: "swapFeeApr", label: t("Fee APY"), value: pct(market.swapFeeApr) },
    { id: "swapFeeApr30d", label: t("Fee APY (30d)"), value: pct(detail.swapFeeApr30d) },
    {
      id: "donations24h",
      label: t("Donations (24h)"),
      value: formatUsd(market.donations24hUsd),
      tooltip: "One-off donations to the pool in the last 24 hours. They are not part of the Fee APY.",
    },
  ]
}

/**
 * Market Rates: LTV, leverage, Net APY and the pool's fee type. The borrow cost is the debt asset group's Borrow APY,
 * so it is not repeated here (L10).
 */
export function buildLoopMarketRates(detail: LoopMarketDetail, t: Translate): QuickStat[] {
  const { market } = detail
  return [
    // The Loop list's precision ("73.5%", "74%"), so the two never read 74.00% and 74% (N9).
    { id: "maxLtv", label: t("Max LTV"), value: formatLtvPct(market.collateralFactor * 100) },
    // The leverage Net APY is quoted at, as the Loop list's column, so the two figures describe one loop (a max
    // leverage beside an APY at the target read as that APY at max). The slider may open lower (`loopOpeningLeverage`) and
    // reach higher, so this one is named for what it is, not "Leverage" a second time (24 Dec).
    {
      id: "leverage",
      label: t("APY leverage"),
      value: formatMultiple(loopQuotedLeverage(market)),
      tooltip: "The leverage the Net APY is worked out at. Your own loop runs at the leverage you set on the slider.",
    },
    // Without swap fees yet (a new testnet pool) the Net APY is only the borrow cost: say so, not a bare negative (B1p).
    // Just "Net APY": no "at 2.61×" beside it (Josue, 22 Dec).
    {
      id: "netApyAtMax",
      label: t("Net APY"),
      value: pct(market.netApyAtMax),
    },
    // The pool's swap fee with its figure ("Volatile fee 0.30%"); left out when the hook does not report it, never the
    // mode alone ("Swap fee: Volatile fee", R2#11).
    ...(loopBaseFee(market.feeMode, detail.feeConfig) != null
      ? [
          {
            id: "feeType",
            label: t("Swap fee"),
            value: loopFeeModeLabel(market.feeMode, t, detail.feeConfig),
            tooltip:
              market.feeMode === "stable"
                ? "The base fee. The hook sets each swap's fee with Uniswap Labs' StablePair pricing, from how far the price is from the pair's reference."
                : "The base fee. The hook sets each swap's fee with Uniswap Labs' VolatilePair pricing, from how the price moves within and between blocks.",
          },
        ]
      : []),
  ]
}

/**
 * What the pool's Uniswap v4 hook does (Josue, 24 Dec), one row for each callback `LoopHook.getHookPermissions` turns on:
 * before and after add liquidity, and before swap. It has no remove-liquidity callback and holds no tokens.
 */
export function buildLoopHookStats(t: Translate): QuickStat[] {
  return [
    {
      id: "hook",
      label: t("Hook"),
      value: "LoopHook",
      tooltip:
        "Avana's hook runs before and after liquidity is added and before every swap. It holds no tokens and never runs when you remove liquidity.",
    },
    {
      id: "beforeAddLiquidity",
      label: t("Before add liquidity"),
      value: t("Checks price range"),
      tooltip: "The hook only accepts liquidity inside this market's price range.",
    },
    {
      id: "afterAddLiquidity",
      label: t("After add liquidity"),
      value: t("Records the amount"),
      tooltip: "The hook records the liquidity a loop adds, so Avana pledges exactly that amount.",
    },
    {
      id: "beforeSwap",
      label: t("Before swap"),
      value: t("Sets the swap fee"),
      tooltip: "The hook sets the fee of every swap from the pool's price at the start of the block.",
    },
  ]
}

/**
 * The Loop page's Key Statistics (L10): four top-row figures (Net APY, Leverage, Max LTV, Total Deposits), then the
 * card's groups: the fees and the pool's hook, then the debt asset's. The pool's other figures are not repeated: its
 * deposits are in the top row, its price in Oracle configuration and what it can borrow in the debt section.
 */
export function buildLoopKeyStatistics(
  detail: LoopMarketDetail,
  t: Translate,
  formatUsd: (usd: number) => string,
): { hero: QuickStat[]; fees: QuickStat[]; hook: QuickStat[]; debt: QuickStat[] } {
  const all = [...buildLoopMarketRates(detail, t), ...buildLoopQuickStats(detail, t, formatUsd)]
  const pick = (ids: readonly string[]) =>
    ids.flatMap((id) => all.filter((stat) => stat.id === id))
  return {
    hero: pick(["netApyAtMax", "leverage", "maxLtv", "tvl"]),
    fees: pick(["swapFeeApr", "swapFeeApr30d", "feeType", "donations24h"]),
    hook: buildLoopHookStats(t),
    debt: buildLoopDebtStats(detail, t, formatUsd),
  }
}

/** A Loop market's debt Spoke from the debt asset's Borrow detail on that Spoke: draw cap = borrowed + what it can still draw. */
function loopDebtSpokeFromAsset(asset: AssetDetail, marketBorrowedFeed?: ChartFeed): LoopDebtSpoke | null {
  const borrowedUsd = asset.row.totalBorrowedUsd
  const availableUsd = asset.row.availableUsd
  if (!Number.isFinite(borrowedUsd) || !Number.isFinite(availableUsd)) return null
  const drawCapUsd = borrowedUsd + availableUsd
  // This market's own debt is where its Borrowed line ends today.
  const marketBorrowedUsd = marketBorrowedFeed?.rangeData.All?.at(-1)?.value
  return {
    name: asset.row.spokeLabel,
    ...(marketBorrowedUsd != null ? { marketBorrowedUsd } : {}),
    borrowedUsd,
    drawCapUsd,
    utilizationPct: drawCapUsd > 0 ? (borrowedUsd / drawCapUsd) * 100 : 0,
  }
}
