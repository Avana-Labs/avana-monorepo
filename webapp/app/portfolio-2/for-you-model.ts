/**
 * "For you" cards: notification highlights plus suggestions computed from the wallet's live state. A card exists only
 * while its condition holds, so it disappears once resolved (the debt repaid, the points claimed, the quest done).
 */

export type ForYouKind = "health" | "notification" | "rewards" | "suggestion" | "quest"

export type ForYouCard = {
  /** Stable while the condition holds, so a dismissal sticks; changes when the situation does. */
  id: string
  kind: ForYouKind
  /** Points a suggestion earns, shown beside the kind label. */
  points?: number
  /** Token symbol for the card's icon; none draws the kind's own icon. */
  iconSymbol?: string
  title: string
  /** The starred reason line. */
  reason: string
  /** The big figure: "5.22%", "1,240 pts"; `figureAfter` draws "before → after". */
  figure: string
  figureAfter?: string
  figureTone?: "positive" | "warning" | "danger" | "default"
  caption: string
  href: string
}

export const FOR_YOU_KIND_LABEL: Record<ForYouKind, string> = {
  health: "Health alert",
  notification: "Notification",
  rewards: "Rewards",
  suggestion: "Suggestion",
  quest: "Quest",
}

/** A repay nudge appears below this health factor (the top of the Watch band). */
export const REPAY_NUDGE_BELOW_HF = 1.75
/** The health factor the nudge's repayment lifts the account to. */
export const REPAY_NUDGE_TARGET_HF = 2.25

/**
 * The repayment (USD) that lifts an account from `borrowedUsd` debt to `targetHf`, given its liquidation value.
 * HF = liquidation value ÷ debt, so the debt after is liquidation value ÷ target. Rounded up to two significant
 * figures so the card names a plain amount; null when no repayment is needed or the account has no liquidation value.
 */
export function repayToReachHealthFactor(
  liquidationValueUsd: number,
  borrowedUsd: number,
  targetHf = REPAY_NUDGE_TARGET_HF,
): { repayUsd: number; healthFactorAfter: number } | null {
  if (!(liquidationValueUsd > 0) || !(borrowedUsd > 0) || !(targetHf > 0)) return null
  const exact = borrowedUsd - liquidationValueUsd / targetHf
  if (!(exact > 0)) return null
  const repayUsd = Math.min(borrowedUsd, roundUpSignificant(exact, 2))
  const remaining = borrowedUsd - repayUsd
  return { repayUsd, healthFactorAfter: remaining > 0 ? liquidationValueUsd / remaining : Number.POSITIVE_INFINITY }
}

export function roundUpSignificant(value: number, digits: number): number {
  if (!(value > 0)) return 0
  const magnitude = 10 ** (Math.floor(Math.log10(value)) - digits + 1)
  return Math.ceil(value / magnitude) * magnitude
}

/** Yearly earnings of `amountUsd` at `apyPct`. */
export function yearlyEarningsUsd(amountUsd: number, apyPct: number): number {
  return amountUsd > 0 && apyPct > 0 ? (amountUsd * apyPct) / 100 : 0
}

/** Health first, then notifications, rewards, suggestions by value, quests last. Dismissed cards drop out. */
export function orderForYouCards(cards: readonly ForYouCard[], dismissed: ReadonlySet<string>): ForYouCard[] {
  const rank: Record<ForYouKind, number> = { health: 0, notification: 1, rewards: 2, suggestion: 3, quest: 4 }
  const seen = new Set<string>()
  return cards
    .filter((card) => {
      if (dismissed.has(card.id) || seen.has(card.id)) return false
      seen.add(card.id)
      return true
    })
    .map((card, index) => ({ card, index }))
    .sort((left, right) => rank[left.card.kind] - rank[right.card.kind] || left.index - right.index)
    .map(({ card }) => card)
}
