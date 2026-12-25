import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"

export const SANDBOX_OPENING_PREFIX = "sandbox-open:"

export function parseSandboxOpening(positionId: string): { marketId: string; amountUsd: number } | null {
  if (!positionId.startsWith(SANDBOX_OPENING_PREFIX)) return null
  const rest = positionId.slice(SANDBOX_OPENING_PREFIX.length)
  const at = rest.lastIndexOf(":")
  if (at <= 0) return null
  const amountUsd = Number(rest.slice(at + 1))
  return Number.isFinite(amountUsd) && amountUsd > 0 ? { marketId: rest.slice(0, at), amountUsd } : null
}

export function sandboxOpeningPosition(market: LoopMarket, amountUsd: number): LoopPosition {
  return {
    id: `${SANDBOX_OPENING_PREFIX}${market.poolSlug}:${amountUsd}`,
    marketSlug: market.poolSlug,
    chainId: market.chainId,
    marketId: market.marketId,
    positionKey: `0x${"0".repeat(64)}`,
    tickLower: market.tickLower,
    tickUpper: market.tickUpper,
    liquidity: 0n,
    collateralValueUsd: amountUsd,
    debtValueUsd: 0,
    healthFactor: null,
    collateralFactor: market.collateralFactor,
    leverage: 1,
    debtReserveIds: [],
    sharesAccount: false,
  }
}

export const SANDBOX_ADDING_PREFIX = "sandbox-add:"

export function parseSandboxAdding(positionId: string): { positionId: string; amountUsd: number } | null {
  if (!positionId.startsWith(SANDBOX_ADDING_PREFIX)) return null
  const rest = positionId.slice(SANDBOX_ADDING_PREFIX.length)
  const at = rest.lastIndexOf(":")
  if (at <= 0) return null
  const amountUsd = Number(rest.slice(at + 1))
  return Number.isFinite(amountUsd) && amountUsd > 0 ? { positionId: rest.slice(0, at), amountUsd } : null
}

export function sandboxAddingPosition(position: LoopPosition, amountUsd: number): LoopPosition {
  const collateralValueUsd = position.collateralValueUsd + amountUsd
  const equity = Math.max(0, collateralValueUsd - position.debtValueUsd)
  return {
    ...position,
    id: `${SANDBOX_ADDING_PREFIX}${position.id}:${amountUsd}`,
    collateralValueUsd,
    leverage: equity > 0 ? collateralValueUsd / equity : 1,
  }
}

/** The most collateral (USD) a Sandbox loop at `leverage` can take from `budgetUsd` and still pay its Avana fee, on the debt it borrows, in the same token. */
export function sandboxLoopMaxUsd(
  budgetUsd: number,
  leverage: number,
  position?: Pick<LoopPosition, "collateralValueUsd" | "debtValueUsd"> | null,
): number {
  if (!(budgetUsd > 0)) return 0
  const target = Number.isFinite(leverage) ? Math.max(1, leverage) : 1
  const collateralUsd = position?.collateralValueUsd ?? 0
  const equityUsd = collateralUsd - (position?.debtValueUsd ?? 0)
  // The debt before the swaps' cost, which only lowers it: the fee this leaves room for is never under the charged one.
  const feeUsd = (amountUsd: number) =>
    frontendFeeUsd("loop", Math.max(0, target * (equityUsd + amountUsd) - (collateralUsd + amountUsd)))
  let amountUsd = budgetUsd
  // Each pass is off by the fee rate times the leverage (under 0.1) of the pass before.
  for (let pass = 0; pass < 12; pass += 1) amountUsd = Math.max(0, budgetUsd - feeUsd(amountUsd))
  return amountUsd
}
