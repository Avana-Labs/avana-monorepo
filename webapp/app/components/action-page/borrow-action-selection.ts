import { formatUnits } from "viem"
import type { useBorrowSessionContext } from "@/app/lib/avana-session/avana-sessions-provider"
import { maxFillAmount, tokenInputDecimals } from "@/app/lib/action-system/amount-input"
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
  /** The whole debt: an amount within a cent of it repays all of it, since Max shows it cut to cents. */
  debtUsd6 = 0n,
) {
  const priceUsd = usd6ToNumber(debtUnitPriceUsd6(state, position))
  if (!(priceUsd > 0)) return null
  const typedUsd = tokenAmount * priceUsd
  const debtUsd = usd6ToNumber(debtUsd6)
  return { priceUsd, amountUsd: debtUsd > typedUsd && debtUsd - typedUsd < 0.01 ? debtUsd : typedUsd }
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
 * The LP to pledge, in USD6. Max shows the balance rounded to the cent, up to half a cent over it, so an amount that
 * close pledges all of it, never more than is held. One within a cent under it does too: that left $0.01 of LP dust.
 */
export function pledgeAmountUsd6(typedUsd6: bigint, availableUsd6: bigint): bigint {
  const gap = availableUsd6 - typedUsd6
  return gap >= -5_000n && gap < 10_000n ? availableUsd6 : typedUsd6
}

/**
 * What picking an LP position fills on Pledge: the wallet's LP value in that market, in USD, rounded to the cent as
 * Portfolio and Borrow show it. Cut instead, one LP read $10,316.20 here and $10,316.21 there. `pledgeAmountUsd6`
 * keeps the pledge at what the wallet holds. From the raw USD6 value, as a float product lost a cent (M26). Nothing
 * held fills nothing.
 */
export function pledgeFillAmount(lpUsd6: bigint): string {
  return lpUsd6 > 0n ? maxFillAmount(formatUnits((lpUsd6 + 5_000n) / 10_000n, 2), 2) : ""
}

/**
 * Repay's Max in debt tokens, from the raw USD6 debt and the token's USD6 price: the exact quotient cut to about a
 * cent's worth ("500", not "500.001215", S7-37), never above what is owed (M26); `repayUsdForTokenAmount` repays the
 * rest of that cent too. Without a price, the debt in USD, as
 * the Outstanding debt line reads it.
 */
export function repayMaxFillAmount(debtUsd6: bigint, priceUsd6: bigint): string {
  if (debtUsd6 <= 0n) return "0"
  const owed = priceUsd6 > 0n ? formatUnits((debtUsd6 * 10n ** 18n) / priceUsd6, 18) : formatUnits(debtUsd6, 6)
  return maxFillAmount(owed, priceUsd6 > 0n ? tokenInputDecimals(usd6ToNumber(priceUsd6)) : 2)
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

/**
 * The wallet's LP of the opened pool when the opened market holds none of it: a pool is listed once per Spoke and
 * band, so the LP often sits in a sibling market. One on the opened market's own Spoke comes first; a pick from
 * another Spoke put a "Stable LPs" pledge under "Loop Smart" in the review (S7-13).
 */
export function samePairSupplyItem(
  marketId: string,
  items: ReadonlyArray<{ id: string }>,
  markets: Readonly<Record<string, { spokeId?: string; display: { name?: string } } | undefined>>,
): string | null {
  const opened = markets[marketId]
  const name = opened?.display.name?.trim().toLowerCase()
  if (!name) return null
  const samePair = items.filter((item) => markets[item.id]?.display.name?.trim().toLowerCase() === name)
  const sameSpoke = opened?.spokeId ? samePair.find((item) => markets[item.id]?.spokeId === opened.spokeId) : undefined
  return (sameSpoke ?? samePair[0])?.id ?? null
}
