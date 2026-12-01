import type { Address, Hex } from "viem"
import type {
  LoopCashflow,
  LoopMarketDetail as ServerLoopMarketDetail,
  LoopMarketRow as ServerLoopMarketRow,
} from "@/convex/lib/loop"
import type { LoopPositionRef, LoopPositionView } from "@/convex/loop"
import { LOOP_ACTION_MAX_LEVERAGE } from "./leverage-limits"
import { loopNetApy } from "./read-model"
import type { LoopFeeMode, LoopMarket, LoopPositionCashflow, LoopRange } from "./types"

/**
 * The boundary between the Loop pages and services/convex (`services/convex/convex/loop.ts`):
 * - `api.loop.markets({ chainId? })` → LoopMarketRow[]
 * - `api.loop.market({ slug })` → LoopMarketDetail | null
 * - `api.loop.positionsForWallet({ wallet })` → LoopPositionRef[]
 * - `api.loop.position({ chainId, lpVault, positionKey, live? })` → LoopPositionView (cashflow with the live reads)
 * Everything the server does not report but follows from what it does (net APY at max leverage, the minimum health
 * factor, the maximum leverage) is derived here; nothing is invented.
 */
export type { ServerLoopMarketDetail, ServerLoopMarketRow, LoopPositionRef, LoopPositionView, LoopCashflow }

/** Aave V4 allows a borrow while the health factor stays at or above 1; the market's max LTV binds each draw. */
export const LOOP_PROTOCOL_MIN_HEALTH_FACTOR = 1

const lower = (value: string) => value.toLowerCase()

/** Maximum leverage the market's max LTV allows: 1 / (1 − LTV), within the action ceiling. */
export function loopMaxLeverageFromLtv(maxLtv: number) {
  if (!(maxLtv > 0)) return 1
  return maxLtv >= 1 ? LOOP_ACTION_MAX_LEVERAGE : Math.min(LOOP_ACTION_MAX_LEVERAGE, 1 / (1 - maxLtv))
}

/**
 * The pool's fee mode from services/convex. Every Loop pool has a dynamic fee with one mode: StablePair for pegged
 * pairs (USDC/USDT), VolatilePair for the others (WETH/USDC, wstETH/WETH, WBTC/USDC). Any value that does not name
 * the stable mode reads as volatile.
 */
export function loopFeeModeOf(feeType: string): LoopFeeMode {
  return /stable/i.test(feeType) ? "stable" : "volatile"
}

/** The market's range from its kind and band: a Custom band's edges as percentages from the band's center price. */
export function loopRangeOf(row: Pick<ServerLoopMarketRow, "kind" | "band">): LoopRange {
  if (row.kind === "full-range") return { kind: "full", lowerPct: 0, upperPct: 0 }
  const half = (row.band.upper - row.band.lower) / 2
  return {
    kind: "custom",
    lowerPct: (1 - Math.pow(1.0001, -half)) * 100,
    upperPct: (Math.pow(1.0001, half) - 1) * 100,
  }
}

/** The Borrow page's figures a Loop market reuses: its LP pool row and the debt asset's borrow row. */
export type LoopBorrowData = {
  pool?: { tvlUsd: number; feeTier?: string; spoke?: string } | null
  /** Borrowable assets of the market's Spoke (`BorrowableAsset`: APR and utilization in percent). */
  assets?: ReadonlyArray<{
    symbol: string
    borrowApr: number
    availableUsd: number
    utilization: number
    spokeId?: string
  }>
}

/** `/loop/markets/<pool slug>--<debt symbol>`: one Loop market per (LP market, debt reserve). */
export function loopMarketSlug(poolSlug: string, debtSymbol: string) {
  return `${poolSlug}--${debtSymbol.toLowerCase()}`
}

export function parseLoopMarketSlug(slug: string): { poolSlug: string; debtSymbol: string } | null {
  const at = slug.lastIndexOf("--")
  if (at <= 0 || at + 2 >= slug.length) return null
  return { poolSlug: slug.slice(0, at), debtSymbol: slug.slice(at + 2) }
}

/**
 * The Loop markets of one LP market: a Loop market is (LP collateral market) × (debt reserve), and the contract only
 * borrows one of the pool's two tokens, so a USDC/USDT pool gives up to two (borrow USDC, borrow USDT). The pool and
 * debt figures come from the Borrow data when given; `loop.markets` adds only the hook, the fee type and the swap-fee
 * APR without donations.
 */
export function loopMarketsFromRow(row: ServerLoopMarketRow, borrow: LoopBorrowData = {}): LoopMarket[] {
  const tokens = row.pair.tokens.map(lower)
  const token = (index: 0 | 1) => ({
    address: row.pair.tokens[index] as Address,
    symbol: row.pair.symbols[index],
    decimals: row.pair.decimals[index],
    priceUsd: null,
  })
  const collateralFactor = row.maxLtvPct / 100
  const maxLeverage = loopMaxLeverageFromLtv(collateralFactor)
  const swapFeeApr = row.swapFeeAprPct / 100
  const seen = new Set<number>()
  return row.borrow.flatMap((reserve): LoopMarket[] => {
    const index = reserve.asset ? tokens.indexOf(lower(reserve.asset)) : -1
    if (index < 0 || seen.has(index)) return []
    seen.add(index)
    const debtToken = token(index === 0 ? 0 : 1)
    const asset = borrow.assets?.find(
      (entry) =>
        lower(entry.symbol) === lower(debtToken.symbol) &&
        (!borrow.pool?.spoke || !entry.spokeId || lower(entry.spokeId) === lower(borrow.pool.spoke)),
    )
    const borrowApy = (asset ? asset.borrowApr : reserve.borrowApyPct) / 100
    return [
      {
        id: loopMarketSlug(row.slug, debtToken.symbol),
        chainId: row.chainId,
        marketId: row.marketId,
        integrationId: row.integrationId,
        poolSlug: row.slug,
        poolId: row.poolId as Hex,
        hook: row.hook as Address,
        pairLabel: `${row.pair.symbols[0]} / ${row.pair.symbols[1]}`,
        token0: token(0),
        token1: token(1),
        debt: { ...debtToken, reserveId: reserve.reserveId, borrowApy },
        feeMode: loopFeeModeOf(row.feeType),
        range: loopRangeOf(row),
        tickLower: row.band.lower,
        tickUpper: row.band.upper,
        collateralFactor,
        minHealthFactor: LOOP_PROTOCOL_MIN_HEALTH_FACTOR,
        maxLeverage,
        swapFeeApr,
        donations24hUsd: row.donations24hUsd,
        netApyAtMax: loopNetApy(swapFeeApr, borrowApy, maxLeverage),
        tvlUsd: borrow.pool?.tvlUsd ?? row.tvlUsd,
        availableLiquidityUsd: asset ? asset.availableUsd : null,
        ...(asset ? { utilizationPct: asset.utilization } : {}),
        status: row.active ? "active" : "paused",
      },
    ]
  })
}

export function loopMarketsFromRows(
  rows: readonly ServerLoopMarketRow[],
  borrowFor: (poolSlug: string) => LoopBorrowData = () => ({}),
): LoopMarket[] {
  return rows.flatMap((row) => loopMarketsFromRow(row, borrowFor(row.slug)))
}

/** The other Loop market of the same LP market (the pool's other token as debt), when it is listed. */
export function siblingLoopMarkets(markets: readonly LoopMarket[], market: Pick<LoopMarket, "poolSlug">) {
  return markets.filter((entry) => entry.poolSlug === market.poolSlug)
}

type Prices = { token0: number | null; token1: number | null; eth: number | null }

const amount = (units: string | undefined, decimals: number) => Number(units ?? "0") / 10 ** decimals
const pairUsd = (pair: readonly [string, string], market: LoopMarket, prices: Prices) =>
  amount(pair[0], market.token0.decimals) * (prices.token0 ?? 0) +
  amount(pair[1], market.token1.decimals) * (prices.token1 ?? 0)

/**
 * A position's cash flow in USD from `loop.position`'s base-unit cashflow and ledger. Each part stays apart; the
 * interest is the market's debt reserve's. Gas joins the execution costs only when an ETH price is known.
 */
export function loopPositionCashflowUsd(
  view: Pick<LoopPositionView, "cashflow" | "ledger" | "position">,
  market: LoopMarket,
  prices: Prices,
): LoopPositionCashflow | null {
  const cashflow = view.cashflow
  if (!cashflow) return null
  const debtPrice =
    market.debt.address.toLowerCase() === market.token0.address.toLowerCase() ? prices.token0 : prices.token1
  const interest = cashflow.borrowInterest.find((entry) => entry.reserveId === market.debt.reserveId)
  const sums = view.ledger.debt.find((entry) => entry.reserveId === market.debt.reserveId)
  const principalUnits = sums ? Number(sums.borrowed) - Number(sums.repaid) : 0
  const gasUsd = prices.eth ? (Number(cashflow.executionCosts.gasWei) / 1e18) * prices.eth : 0
  return {
    swapFeesUsd: pairUsd(cashflow.swapFeesEarned, market, prices),
    donationsUsd: pairUsd(cashflow.donationsReceived, market, prices),
    donationsVerified: view.ledger.donatesUnverified === 0,
    borrowInterestUsd:
      interest?.accrued != null ? amount(interest.accrued, market.debt.decimals) * (debtPrice ?? 0) : 0,
    debtPrincipalUsd: (Math.max(0, principalUnits) / 10 ** market.debt.decimals) * (debtPrice ?? 0),
    executionCostsUsd: pairUsd(cashflow.executionCosts.swapFees, market, prices) + gasUsd,
    projectedInterestApyPct: interest?.projectedApyPct ?? null,
    since: view.position.pledgedAt,
  }
}
