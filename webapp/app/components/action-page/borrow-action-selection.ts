import { formatUnits } from "viem"
import type { useBorrowSessionContext } from "@/app/lib/avana-session/avana-sessions-provider"
import { maxFillAmount } from "@/app/lib/action-system/amount-input"
import { usd6ToNumber } from "@/app/lib/borrow-system/model"

type BorrowSession = ReturnType<typeof useBorrowSessionContext>

/**
 * The Repay input and its Max are debt-token quantities, but the engine repays a USD value.
 * The preview, the submitted intent and the receipt all convert here so they cannot drift.
 */
export function repayUsdForTokenAmount(
  state: BorrowSession["state"],
  position: DebtUnitPosition,
  tokenAmount: number,
) {
  const priceUsd = usd6ToNumber(debtUnitPriceUsd6(state, position))
  if (!(priceUsd > 0)) return null
  return { priceUsd, amountUsd: tokenAmount * priceUsd }
}

type DebtUnitPosition = { assetId: string; priceAtBorrowUsd6?: bigint }

/**
 * The USD6 the engine books per debt token: the price captured at borrow. The engine keeps debt as USD at that price
 * plus interest, so dividing by it gives the debt in token units (1 stETH borrowed reads 1 stETH owed, whatever the
 * price does since). Positions stored before the price was kept fall back to the live price.
 */
export function debtUnitPriceUsd6(state: BorrowSession["state"], position: DebtUnitPosition): bigint {
  const atBorrow = position.priceAtBorrowUsd6
  if (atBorrow && atBorrow > 0n) return atBorrow
  return state.assets[position.assetId]?.snapshot.priceUsd6 ?? 0n
}

/**
 * What picking an LP position fills on Pledge: the wallet's LP value in that market, in USD, cut to cents from its raw
 * USD6 value so it never exceeds what the wallet holds. A float floor of `usd × 100` lost a cent (570.67 filled
 * 570.66, M26). Nothing held fills nothing.
 */
/**
 * The LP to pledge, in USD6. Max shows the balance cut to cents, so a typed amount within a cent of the whole balance
 * pledges all of it: the cut left $0.01 of LP dust in the wallet.
 */
export function pledgeAmountUsd6(typedUsd6: bigint, availableUsd6: bigint): bigint {
  const gap = availableUsd6 - typedUsd6
  return gap > 0n && gap < 10_000n ? availableUsd6 : typedUsd6
}

export function pledgeFillAmount(lpUsd6: bigint): string {
  return lpUsd6 > 0n ? maxFillAmount(formatUnits(lpUsd6, 6), 2) : ""
}

/**
 * Repay's Max in debt tokens, from the raw USD6 debt and the token's USD6 price: the exact quotient cut at 6 decimals,
 * never above what is owed (a float quotient could print a last digit above it, M26). Without a price, the debt in
 * USD, as the Outstanding debt line reads it.
 */
export function repayMaxFillAmount(debtUsd6: bigint, priceUsd6: bigint): string {
  if (debtUsd6 <= 0n) return "0"
  const owed = priceUsd6 > 0n ? formatUnits((debtUsd6 * 10n ** 18n) / priceUsd6, 18) : formatUnits(debtUsd6, 6)
  return maxFillAmount(owed, 6)
}

export function resolveClaimPositions(
  session: BorrowSession,
  walletId: string,
  marketId: string,
  claimPositionId?: string,
) {
  const positions = session.state.accounts[walletId]?.rewardPositions ?? []
  if (claimPositionId) {
    const selected = positions.find((position) => position.id === claimPositionId)
    if (selected) return [selected]
  }
  if (!marketId) return positions
  return positions.filter((position) => position.marketId === marketId)
}

export function selectionsFromPositions(positions: ReadonlyArray<{ id: string }>) {
  const selections: Record<string, boolean> = {}
  for (const position of positions) selections[position.id] = true
  return selections
}
