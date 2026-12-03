import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"

/**
 * A Sandbox loop the wallet is about to open (no position yet) travels through the Loop session as a
 * position id `sandbox-open:<multiply market id>:<USD value pledged>`.
 */
export const SANDBOX_OPENING_PREFIX = "sandbox-open:"

export function parseSandboxOpening(positionId: string): { marketId: string; amountUsd: number } | null {
  if (!positionId.startsWith(SANDBOX_OPENING_PREFIX)) return null
  const rest = positionId.slice(SANDBOX_OPENING_PREFIX.length)
  const at = rest.lastIndexOf(":")
  if (at <= 0) return null
  const amountUsd = Number(rest.slice(at + 1))
  return Number.isFinite(amountUsd) && amountUsd > 0 ? { marketId: rest.slice(0, at), amountUsd } : null
}

/**
 * A Sandbox loop that does not exist yet: the typed USD value of the pair at 1x, no debt. The Sandbox
 * adapter reads the market and value back from its id and opens it at the chosen leverage.
 */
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
