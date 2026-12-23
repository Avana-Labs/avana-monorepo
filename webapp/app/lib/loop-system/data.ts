import type { Address, Hex } from "viem"
import { LOOP_ROUTED_DEBT_SYMBOL, loopCategoryOf } from "./categories"
import type {
  LoopCashflow,
  LoopMarketDetail as ServerLoopMarketDetail,
  LoopMarketRow as ServerLoopMarketRow,
} from "@/convex/lib/loop"
import type { LoopPositionRef, LoopPositionView } from "@/convex/loop"
import { fixtureFeeAprPct } from "@/app/lib/market-fixtures"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import { LOOP_ACTION_MAX_LEVERAGE } from "./leverage-limits"
import { loopHeadline } from "./read-model"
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
  pool?: {
    tvlUsd: number
    feeTier?: string
    spoke?: string
    venue?: string
    spokeLabel?: string
    /** The market's collateral risk premium (bps): a fixture Hub's rate is paid × (1 + it). */
    riskPremiumBps?: number
  } | null
  /** The band market's own snapshot figures. */
  band?: { tvlUsd?: number; liquidationThreshold?: number } | null
  /** Borrowable assets of the market's Spoke (`BorrowableAsset`: APR and utilization in percent). */
  assets?: ReadonlyArray<{
    symbol: string
    borrowApr: number
    availableUsd: number
    utilization: number
    spokeId?: string
    /** Its Hub's rate is a test network's fixture (lib/market-fixtures): `borrowApr` is that Hub rate. */
    fixture?: boolean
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
/** GHO's decimals (the reserve row names the asset and symbol only). */
const LOOP_ROUTED_DEBT_DECIMALS = 18

/** The market's headline Net APY and the leverage it is quoted at (`loopHeadline`). */
function headlineOf(...args: Parameters<typeof loopHeadline>) {
  const { targetLeverage, netApy } = loopHeadline(...args)
  return { netApyAtMax: netApy, targetLeverage }
}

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
  const fixtureFeeApr = fixtureFeeAprPct(row.chainId, row.pair.symbols[0], row.pair.symbols[1])
  const swapFeeApr = aprToApyPct(fixtureFeeApr ?? row.swapFeeAprPct) / 100
  const seen = new Set<number>()
  return row.borrow.flatMap((reserve): LoopMarket[] => {
    const index = reserve.asset ? tokens.indexOf(lower(reserve.asset)) : -1
    // GHO is not a pool token: the executor routes it into both tokens (multi-hop swaps).
    const routed = index < 0 && Boolean(reserve.asset) && reserve.symbol?.toUpperCase() === LOOP_ROUTED_DEBT_SYMBOL
    const slot = routed ? -1 : index
    if ((index < 0 && !routed) || seen.has(slot)) return []
    seen.add(slot)
    const debtToken = routed
      ? {
          address: reserve.asset as Address,
          symbol: LOOP_ROUTED_DEBT_SYMBOL,
          decimals: LOOP_ROUTED_DEBT_DECIMALS,
          priceUsd: null,
        }
      : token(index === 0 ? 0 : 1)
    const asset = borrow.assets?.find(
      (entry) =>
        lower(entry.symbol) === lower(debtToken.symbol) &&
        (!borrow.pool?.spoke || !entry.spokeId || lower(entry.spokeId) === lower(borrow.pool.spoke)),
    )
    // The row's own rate (the drawn rate with this market's collateral risk), so every page that builds this market
    // reads one borrow cost, whichever Borrow figures it holds. The asset's rate only fills a row without one. On a
    // test network's fixture Hub the chain's rate is at ~0% usage: the Hub's fixture rate × (1 + the collateral risk)
    // is paid instead, as an APY, the unit the row quotes.
    const borrowApy =
      (asset?.fixture
        ? aprToApyPct(asset.borrowApr * (1 + (borrow.pool?.riskPremiumBps ?? 0) / 10_000))
        : reserve.borrowApyPct > 0
          ? reserve.borrowApyPct
          : (asset?.borrowApr ?? 0)) / 100
    // Loop lists only the three categories; a pair borrowing an unrelated own token (WETH/USDC borrowing USDC) is not one.
    const category = loopCategoryOf([row.pair.symbols[0], row.pair.symbols[1]], debtToken.symbol)
    if (!category) return []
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
        // The pool as the detail hero names it (its Borrow pool detail's venue, Spoke label and fee tier).
        ...(borrow.pool?.venue ? { poolVenue: borrow.pool.venue.split(" · ")[0]?.trim() ?? borrow.pool.venue } : {}),
        ...(borrow.pool?.spokeLabel ? { poolMarketLabel: borrow.pool.spokeLabel } : {}),
        ...(borrow.pool?.feeTier ? { poolFeeTier: borrow.pool.feeTier } : {}),
        token0: token(0),
        token1: token(1),
        debt: {
          ...debtToken,
          reserveId: reserve.reserveId,
          borrowApy,
          ...(borrow.pool?.riskPremiumBps != null ? { riskPremiumBps: borrow.pool.riskPremiumBps } : {}),
        },
        debtRouted: routed,
        category,
        feeMode: loopFeeModeOf(row.feeType),
        bands: [
          {
            slug: row.slug,
            marketId: row.marketId,
            integrationId: row.integrationId,
            range: loopRangeOf(row),
            tickLower: row.band.lower,
            tickUpper: row.band.upper,
            collateralFactor,
            ...(borrow.band?.liquidationThreshold != null
              ? { liquidationThreshold: borrow.band.liquidationThreshold }
              : {}),
            maxLeverage,
            swapFeeApr,
            tvlUsd: borrow.band?.tvlUsd ?? borrow.pool?.tvlUsd ?? row.tvlUsd,
          },
        ],
        tickLower: row.band.lower,
        tickUpper: row.band.upper,
        collateralFactor,
        minHealthFactor: LOOP_PROTOCOL_MIN_HEALTH_FACTOR,
        maxLeverage,
        swapFeeApr,
        ...(fixtureFeeApr != null ? { fixture: true } : {}),
        donations24hUsd: row.donations24hUsd,
        ...headlineOf(swapFeeApr, borrowApy, collateralFactor, category, maxLeverage),
        tvlUsd: borrow.pool?.tvlUsd ?? row.tvlUsd,
        availableLiquidityUsd: asset ? asset.availableUsd : null,
        ...(asset ? { utilizationPct: asset.utilization } : {}),
        status: row.active ? "active" : "paused",
      },
    ]
  })
}

/**
 * One Loop market per (pool, debt token): a pool's band markets (Full range, Custom) are one row, since RiskModule
 * routes each NFT to its band on chain. The pool reads as its canonical band (Full range when listed); leverage and
 * collateral factor are up to the best band's, net APY the best band's, TVL the sum over bands. The debt reserve is the
 * Spoke's, the same for every band.
 *
 * A pool listed again has more than one Custom range market: it routes new LPs to the newest (the highest market id)
 * and the older one only keeps its positions. The older one stays in `bands`, last, so a position in it finds its
 * market, but the row never quotes it.
 */
export function loopMarketsFromRows(
  rows: readonly ServerLoopMarketRow[],
  borrowFor: (marketSlug: string) => LoopBorrowData = () => ({}),
): LoopMarket[] {
  const pools = new Map<string, ServerLoopMarketRow[]>()
  for (const row of rows) {
    const key = `${row.chainId}:${lower(row.poolId)}`
    pools.set(key, [...(pools.get(key) ?? []), row])
  }
  return [...pools.values()].flatMap((bandRows) => {
    // The route moves when the newer market is activated, so a listed but inactive one replaces nothing yet.
    const newestCustom = Math.max(
      ...bandRows.filter((row) => row.kind !== "full-range" && row.active).map((row) => Number(row.marketId)),
    )
    const replaced = (row: Pick<ServerLoopMarketRow, "kind" | "marketId">) =>
      row.kind !== "full-range" && Number(row.marketId) < newestCustom
    const ordered = [...bandRows].sort(
      (a, b) =>
        Number(replaced(a)) - Number(replaced(b)) ||
        Number(b.kind === "full-range") - Number(a.kind === "full-range") ||
        Number(a.marketId) - Number(b.marketId),
    )
    const canonical = ordered[0]!
    const replacedIds = new Set(ordered.filter(replaced).map((row) => row.marketId))
    const perBand = ordered.map((row) => loopMarketsFromRow(row, borrowFor(row.slug)))
    // One market per debt token any band lends, read as the canonical band when it lends it too.
    const debts = [...new Set(perBand.flat().map((entry) => entry.debt.symbol))]
    return debts.map((symbol): LoopMarket => {
      const sameDebt = perBand.flatMap((markets) => markets.filter((entry) => entry.debt.symbol === symbol))
      const base = sameDebt[0]!
      const bands = sameDebt.flatMap((entry) => entry.bands)
      // A replaced Custom range takes no new LP: the row's figures come from the markets that do, when there is one.
      const open = sameDebt.filter((entry) => !replacedIds.has(entry.marketId))
      const quoted = open.length > 0 ? open : sameDebt
      const quotedBands = quoted.flatMap((entry) => entry.bands)
      // The row quotes one band throughout (the one with the best net APY), so leverage, swap fee APR and net APY agree.
      const best = quoted.reduce((top, entry) => (entry.netApyAtMax > top.netApyAtMax ? entry : top), quoted[0]!)
      return {
        ...base,
        id: loopMarketSlug(canonical.slug, base.debt.symbol),
        poolSlug: canonical.slug,
        bands,
        collateralFactor: Math.max(...quotedBands.map((band) => band.collateralFactor)),
        maxLeverage: best.maxLeverage,
        swapFeeApr: best.swapFeeApr,
        netApyAtMax: best.netApyAtMax,
        ...(best.targetLeverage != null ? { targetLeverage: best.targetLeverage } : {}),
        tvlUsd: bands.reduce((sum, band) => sum + band.tvlUsd, 0),
        availableLiquidityUsd:
          sameDebt.find((entry) => entry.availableLiquidityUsd != null)?.availableLiquidityUsd ?? null,
        status: sameDebt.some((entry) => entry.status === "active") ? "active" : "paused",
      }
    })
  })
}

/** The Loop market as one of its bands: the band's market id, range and collateral factor, for a quote on an NFT. */
export function loopMarketForBand(market: LoopMarket, marketId: string): LoopMarket | null {
  const band = market.bands.find((entry) => entry.marketId === marketId)
  if (!band) return null
  return {
    ...market,
    marketId: band.marketId,
    integrationId: band.integrationId,
    tickLower: band.tickLower,
    tickUpper: band.tickUpper,
    collateralFactor: band.collateralFactor,
    ...(band.liquidationThreshold != null ? { liquidationThreshold: band.liquidationThreshold } : {}),
    maxLeverage: band.maxLeverage,
    swapFeeApr: band.swapFeeApr,
    ...headlineOf(band.swapFeeApr, market.debt.borrowApy, band.collateralFactor, market.category, band.maxLeverage),
  }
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

/** The debt a pool's Loop defaults to: GHO where the pool offers it, else its first debt market. */
export function defaultLoopDebtMarket<Market extends { debt: { symbol: string } }>(
  markets: readonly Market[],
): Market | null {
  return markets.find((market) => market.debt.symbol.toUpperCase() === LOOP_ROUTED_DEBT_SYMBOL) ?? markets[0] ?? null
}
