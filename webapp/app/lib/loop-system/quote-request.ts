import { parsePositiveActionAmount } from "@/app/lib/action-system/amount-input"
import type { LoopActionType } from "./contracts"

/** Below the current leverage by more than this, the leverage screen reduces leverage. */
export const LOOP_LEVERAGE_EPSILON = 0.005

/** What a Loop quote answers: the action, its market and position, the leverage to reach and the max slippage. */
export type LoopQuoteRequest = {
  actionType: LoopActionType
  marketSlug: string
  positionId: string
  targetLeverage?: number
  slippageBps?: number
}

/**
 * The quote the action page's inputs ask for, or null while they ask for none. Loop on an existing position waits for
 * the ruler and Deleverage for the debt to repay: opening the page never shows a ready-made action. On the leverage
 * screen, a target below the current leverage reduces it (a deleverage). A Sandbox loop being opened carries its
 * amount in the position's id.
 */
export function loopQuoteRequest(input: {
  kind: LoopActionType
  market: { id: string } | null
  position: { id: string; leverage: number } | null
  leverage: string
  hasUserInput: boolean
  openingNew: boolean
  slippageBps: number | null
}): LoopQuoteRequest | null {
  const { kind, market, position } = input
  if (!market || !position) return null
  const target = parsePositiveActionAmount(kind === "close" ? "1" : input.leverage)
  if (target == null) return null
  if ((kind === "deleverage" || (kind === "loop" && !input.openingNew)) && !input.hasUserInput) return null
  const actionType = kind === "loop" && target < position.leverage - LOOP_LEVERAGE_EPSILON ? "deleverage" : kind
  return {
    actionType,
    marketSlug: market.id,
    positionId: position.id,
    ...(actionType === "close" ? {} : { targetLeverage: target }),
    ...(input.slippageBps != null ? { slippageBps: input.slippageBps } : {}),
  }
}

/**
 * The key a quote is kept under. A quote answers the request with this key and no other: the page reviews and signs
 * it only while its inputs still make this key.
 */
export function loopQuoteKey(request: LoopQuoteRequest): string {
  return [
    request.actionType,
    request.marketSlug,
    request.positionId,
    request.targetLeverage ?? "",
    request.slippageBps ?? "",
  ].join("|")
}
