import type { Address, Hex } from "viem"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { sandboxPoolFeeApr } from "@sandbox/app/lib/sandbox-data/pool-fee-aprs"
import type { MultiplyMarketRecord } from "@sandbox/app/lib/multiply-engine/types"
import { categorizeMarket } from "@/app/lib/markets/category"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import { loopMarketSlug } from "@/app/lib/loop-system/data"
import { LOOP_BAND_FEE_MULTIPLIER, loopHeadline } from "@/app/lib/loop-system/read-model"
import type { LoopCategory } from "@/app/lib/loop-system/categories"
import type { LoopMarket, LoopToken } from "@/app/lib/loop-system/types"

/**
 * The Sandbox's Multiply markets as Loop markets. Every one of the Sandbox catalog's markets is
 * listed (the catalog is kept whole), on the Loop page's three tabs:
 * - Stable Loops: a stablecoin looped against a stablecoin (USDC / GHO, DAI / USDT).
 * - Smart Loops: an ETH or BTC asset looped against its own family (wstETH / ETH, cbBTC / WBTC).
 * - Blue-chip Loops: the rest (ETH / GHO, AAVE / GHO, WBTC / USDT).
 *
 * A Sandbox market loops one collateral token against one debt token: it is read as a one-band
 * Loop market whose "pool" is the collateral / debt pair. The pool's fee APR is the pair's 30-day
 * figure (`SANDBOX_POOL_FEE_APR`, the same one the Sandbox Borrow pool of that pair reads); a pair
 * the table does not list falls back to the collateral's supply APY.
 */

/** One Multiply row of the Sandbox snapshot (`markets.listMultiplyMarketSnapshots`). */
export type SandboxMultiplySnapshotRow = {
  slug: string
  symbol?: string
  maxLtvPct?: number
  suppliedUsd?: number
  borrowedUsd?: number
  availableUsd?: number
  tvlUsd?: number
  utilizationPct?: number
  /** Its Loop Spoke's utilization on the debt asset (borrowed ÷ draw cap), from the Sandbox ledger. */
  spokeUtilizationPct?: number
  supplyApyPct?: number
  borrowAprPct?: number
  /** Its collateral risk (bps), inside `borrowAprPct`. */
  premiumBps?: number
}

const NO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address
const NO_POOL = `0x${"0".repeat(64)}` as Hex
const FULL_RANGE_TICKS = 887_272

function familyOf(symbol: string) {
  return categorizeMarket(symbol)
}

/** The Loop tab of a Sandbox market. */
export function sandboxLoopCategory(collateral: string, debt: string): LoopCategory {
  const a = familyOf(collateral)
  const b = familyOf(debt)
  if (a === "forex" && b === "forex") return "stable"
  if (a === b && (a === "eth" || a === "btc")) return "smart"
  return "blue-chip"
}

function token(symbol: string, priceUsd: number): LoopToken {
  return { address: NO_ADDRESS, symbol, decimals: 18, priceUsd: Number.isFinite(priceUsd) ? priceUsd : null }
}

function finite(value: number | undefined, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}

/** The fields of a Sandbox Multiply market record the Loop fee APR reads (catalog record or engine state). */
type FeeAprRecord = {
  collateralAsset: { symbol: string }
  borrowAsset: { symbol: string }
  economics: { supplyApy: number }
}

/** The Sandbox pool's average fee APR (0..1): the pair's listed figure, else the snapshot's or record's supply APY. */
export function sandboxLoopPoolFeeApr(record: FeeAprRecord, row?: SandboxMultiplySnapshotRow): number {
  const listed = sandboxPoolFeeApr(record.collateralAsset.symbol, record.borrowAsset.symbol)
  if (listed != null) return listed
  return row?.supplyApyPct != null ? row.supplyApyPct / 100 : record.economics.supplyApy
}

/** The Avana band's fee APY (0..1): the pool's average APR times the category's band multiplier, as an APY. */
export function sandboxLoopBandFeeApr(record: FeeAprRecord, row?: SandboxMultiplySnapshotRow): number {
  const category = sandboxLoopCategory(record.collateralAsset.symbol, record.borrowAsset.symbol)
  return aprToApyPct(sandboxLoopPoolFeeApr(record, row) * LOOP_BAND_FEE_MULTIPLIER[category] * 100) / 100
}

export function sandboxLoopMarket(record: MultiplyMarketRecord, row?: SandboxMultiplySnapshotRow): LoopMarket {
  const collateral = record.collateralAsset.symbol
  const debtSymbol = record.borrowAsset.symbol
  // The snapshot row's rate is an APR (its debt asset's Hub rate × (1 + this market's premium), `hub-spoke-ledger`);
  // a Loop quotes its borrow cost as an APY, as on Sepolia (`loop-system/data`).
  const borrowApy = row?.borrowAprPct != null ? aprToApyPct(row.borrowAprPct) / 100 : record.economics.borrowApy
  const collateralFactor = row?.maxLtvPct != null ? row.maxLtvPct / 100 : record.risk.maxLtv
  const maxLeverage = record.risk.publicMaxMultiplier
  const tvlUsd = finite(row?.tvlUsd ?? row?.suppliedUsd, record.economics.availableLiquidityUsd)
  const available = finite(row?.availableUsd, record.economics.availableLiquidityUsd)
  const category = sandboxLoopCategory(collateral, debtSymbol)
  // The Avana band's fee APR: the Sandbox records the pool's average (`LOOP_BAND_FEE_MULTIPLIER`).
  // N2: the headline is the chain markets' own (`loopHeadline`): the Net APY at the leverage of the category's target
  // health factor, and every surface states that leverage beside it. No display cap: a capped figure read below what
  // a position at that leverage earns (ETH / GHO 31.20% listed, 44.79% earned at 1.5x).
  const supplyApy = sandboxLoopBandFeeApr(record, row)
  const quote = loopHeadline(supplyApy, borrowApy, collateralFactor, category, maxLeverage)
  return {
    id: loopMarketSlug(record.id, debtSymbol),
    chainId: 1,
    marketId: String(record.rank),
    integrationId: 0,
    poolSlug: record.id,
    poolId: NO_POOL,
    hook: NO_ADDRESS,
    pairLabel: `${collateral} / ${debtSymbol}`,
    token0: token(collateral, record.collateralAsset.priceUsd),
    token1: token(debtSymbol, record.borrowAsset.priceUsd),
    debt: {
      ...token(debtSymbol, record.borrowAsset.priceUsd),
      reserveId: `${record.id}:${debtSymbol}`,
      borrowApy,
      ...(row?.borrowAprPct != null && row.premiumBps != null ? { riskPremiumBps: row.premiumBps } : {}),
    },
    debtRouted: false,
    category,
    feeMode: category === "stable" ? "stable" : "volatile",
    bands: [
      {
        slug: record.id,
        marketId: String(record.rank),
        integrationId: 0,
        range: { kind: "full", lowerPct: 0, upperPct: 0 },
        tickLower: -FULL_RANGE_TICKS,
        tickUpper: FULL_RANGE_TICKS,
        collateralFactor,
        liquidationThreshold: record.risk.liquidationThreshold,
        maxLeverage,
        swapFeeApr: supplyApy,
        tvlUsd,
      },
    ],
    tickLower: -FULL_RANGE_TICKS,
    tickUpper: FULL_RANGE_TICKS,
    collateralFactor,
    liquidationThreshold: record.risk.liquidationThreshold,
    minHealthFactor: record.risk.minHealthFactor,
    maxLeverage,
    swapFeeApr: supplyApy,
    donations24hUsd: 0,
    netApyAtMax: quote.netApy,
    targetLeverage: quote.targetLeverage,
    tvlUsd,
    availableLiquidityUsd: available,
    ...((row?.spokeUtilizationPct ?? row?.utilizationPct) != null
      ? { utilizationPct: row?.spokeUtilizationPct ?? row?.utilizationPct }
      : {}),
    status: record.ui.status === "active" ? "active" : "paused",
  }
}

/** Every Sandbox Multiply market as a Loop market, with the snapshot's figures where it has them. */
export function sandboxLoopMarkets(rows: readonly SandboxMultiplySnapshotRow[] = []): LoopMarket[] {
  const bySlug = new Map(rows.map((row) => [row.slug, row] as const))
  return MULTIPLY_MARKET_CATALOG.map((record) => sandboxLoopMarket(record, bySlug.get(record.id)))
}

/** The Sandbox Multiply market a Loop market id names (`<multiply id>--<debt>`). */
export function sandboxMultiplyIdOf(loopMarketId: string): string {
  const at = loopMarketId.lastIndexOf("--")
  return at > 0 ? loopMarketId.slice(0, at) : loopMarketId
}
