import type { Address, Hex } from "viem"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { sandboxPoolFeeApr } from "@sandbox/app/lib/sandbox-data/pool-fee-aprs"
import type { MultiplyMarketRecord } from "@sandbox/app/lib/multiply-engine/types"
import { categorizeMarket } from "@/app/lib/markets/category"
import { normalizeBorrowTokenSymbol } from "@/app/lib/borrow-market-rows"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import { loopMarketSlug } from "@/app/lib/loop-system/data"
import { LOOP_BAND_FEE_MULTIPLIER, loopHeadline, loopQuotedAtOpening } from "@/app/lib/loop-system/read-model"
import { loopMaxLeverage } from "@/app/lib/loop-system/leverage-limits"
import type { LoopCategory } from "@/app/lib/loop-system/categories"
import type { LoopMarket, LoopToken } from "@/app/lib/loop-system/types"

export type SandboxMultiplySnapshotRow = {
  slug: string
  symbol?: string
  maxLtvPct?: number
  suppliedUsd?: number
  borrowedUsd?: number
  availableUsd?: number
  tvlUsd?: number
  utilizationPct?: number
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

type FeeAprRecord = {
  collateralAsset: { symbol: string }
  borrowAsset: { symbol: string }
  economics: { supplyApy: number }
}

export function sandboxLoopPoolFeeApr(record: FeeAprRecord, row?: SandboxMultiplySnapshotRow): number {
  const listed = sandboxPoolFeeApr(record.collateralAsset.symbol, record.borrowAsset.symbol)
  if (listed != null) return listed
  return row?.supplyApyPct != null ? row.supplyApyPct / 100 : record.economics.supplyApy
}

export function sandboxLoopBandFeeApr(record: FeeAprRecord, row?: SandboxMultiplySnapshotRow): number {
  const category = sandboxLoopCategory(record.collateralAsset.symbol, record.borrowAsset.symbol)
  return aprToApyPct(sandboxLoopPoolFeeApr(record, row) * LOOP_BAND_FEE_MULTIPLIER[category] * 100) / 100
}

/** The market's public maximum, within the leverage of its Max LTV (the borrow limit). */
export function sandboxLoopMaxLeverage(
  risk: { publicMaxMultiplier: number; maxLtv: number; liquidationThreshold: number },
  collateralFactor = risk.maxLtv,
): number {
  return Math.min(risk.publicMaxMultiplier, loopMaxLeverage(collateralFactor, risk.liquidationThreshold))
}

export function sandboxLoopMarket(record: MultiplyMarketRecord, row?: SandboxMultiplySnapshotRow): LoopMarket {
  const collateral = record.collateralAsset.symbol
  const debtSymbol = record.borrowAsset.symbol
  const borrowApy = row?.borrowAprPct != null ? aprToApyPct(row.borrowAprPct) / 100 : record.economics.borrowApy
  const collateralFactor = row?.maxLtvPct != null ? row.maxLtvPct / 100 : record.risk.maxLtv
  const maxLeverage = sandboxLoopMaxLeverage(record.risk, collateralFactor)
  const tvlUsd = finite(row?.tvlUsd ?? row?.suppliedUsd, record.economics.availableLiquidityUsd)
  const available = finite(row?.availableUsd, record.economics.availableLiquidityUsd)
  const category = sandboxLoopCategory(collateral, debtSymbol)
  // The headline is the chain markets' own: quoted where a new loop opens (`loopQuotedAtOpening`), and every surface states that leverage beside it.
  const supplyApy = sandboxLoopBandFeeApr(record, row)
  const quote = loopHeadline(supplyApy, borrowApy, collateralFactor, category, maxLeverage)
  return loopQuotedAtOpening({
    id: loopMarketSlug(record.id, debtSymbol),
    chainId: 1,
    marketId: String(record.rank),
    integrationId: 0,
    poolSlug: record.id,
    poolId: NO_POOL,
    hook: NO_ADDRESS,
    // Named as Borrow and Portfolio name the same pool ("WETH / USDT", never "ETH / USDT").
    pairLabel: `${normalizeBorrowTokenSymbol(collateral)} / ${normalizeBorrowTokenSymbol(debtSymbol)}`,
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
  })
}

export function sandboxLoopMarkets(rows: readonly SandboxMultiplySnapshotRow[] = []): LoopMarket[] {
  const bySlug = new Map(rows.map((row) => [row.slug, row] as const))
  return MULTIPLY_MARKET_CATALOG.map((record) => sandboxLoopMarket(record, bySlug.get(record.id)))
}

export function sandboxMultiplyIdOf(loopMarketId: string): string {
  const at = loopMarketId.lastIndexOf("--")
  return at > 0 ? loopMarketId.slice(0, at) : loopMarketId
}
