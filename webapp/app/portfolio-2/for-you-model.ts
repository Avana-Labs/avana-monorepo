/**
 * "For you" (P33): three cards, one per product (Lend, Borrow, Loop), each the best market for this wallet in that
 * product right now. Among the markets whose asset or LP the wallet holds, Lend and Loop offer the highest rate and
 * Borrow the lowest; with none held, the product's best market, preferring those deep enough for Hot markets. Lend and
 * Loop carry the Hot markets rail's numbers (its candidates, with M34's preview), so the page never shows two figures
 * for one market; Borrow carries the borrow APR its action page quotes. A market whose icon is missing is never
 * offered. Notifications (points, swaps, confirmations) stay in the bell's panel, behind Show more.
 */

export type ForYouProduct = "lend" | "borrow" | "loop"

/** The strip's cards, in order. */
export const FOR_YOU_PRODUCTS: readonly ForYouProduct[] = ["lend", "borrow", "loop"]

/** Why a market suits the wallet: a token it holds, or the LP it holds or has pledged. */
export type ForYouHeld = { kind: "token"; symbol: string; balance: number } | { kind: "lp"; pair: string }

/** A market For you can offer. */
export type ForYouOffer = {
  product: ForYouProduct
  /** The market the action page opens on. */
  marketId: string
  /** Borrow: the asset to borrow, preselected on the action page. */
  assetId?: string
  /** The token ("USDC", or the asset borrowed) or the pair ("WETH/USDC") the headline names. */
  name: string
  /** The token, or the pair's two tokens, for the icon. */
  iconSymbols: readonly string[]
  /** Percent: supply APY (Lend), borrow APR (Borrow), Net APY at the quoted leverage (Loop). */
  ratePct: number
  tvlUsd: number
  held?: ForYouHeld
  /** M34: the figure is the market's preview (a new chain's market with under 14 days of history). */
  preview?: boolean
}

/** Borrow offers its cheapest market; Lend and Loop their best paying. */
const LOWEST_RATE_FIRST: Record<ForYouProduct, boolean> = { lend: false, borrow: true, loop: false }

/**
 * The product's offer for this wallet: among the markets whose every icon exists and whose rate is above zero, the held
 * ones first, then those at or over `minTvlUsd` (Hot markets' floor, where a rate means something), then any; within
 * a tier the best rate, then the deepest market. Null when the product has no market to offer: a 0% rate is never
 * offered (C31, Josue 7 Dec 2026: on a new network no one has borrowed yet, so every supply APY is a true 0.00%, and a
 * card saying so tells the wallet nothing; the product's card is left out until its market earns).
 */
export function pickForYouOffer(
  offers: readonly ForYouOffer[],
  product: ForYouProduct,
  hasIcon: (symbol: string) => boolean,
  minTvlUsd: number,
): ForYouOffer | null {
  const usable = offers.filter(
    (offer) =>
      offer.product === product &&
      Number.isFinite(offer.ratePct) &&
      offer.ratePct > 0 &&
      offer.iconSymbols.length > 0 &&
      offer.iconSymbols.every(hasIcon),
  )
  const lowestFirst = LOWEST_RATE_FIRST[product]
  const better = (left: ForYouOffer, right: ForYouOffer) =>
    (lowestFirst ? left.ratePct - right.ratePct : right.ratePct - left.ratePct) || right.tvlUsd - left.tvlUsd
  const tiers = [usable.filter((offer) => offer.held), usable.filter((offer) => offer.tvlUsd >= minTvlUsd), usable]
  for (const tier of tiers) {
    const best = [...tier].sort(better)[0]
    if (best) return best
  }
  return null
}

/** One symbol as markets and wallets compare it: upper case, native ETH as WETH. */
export function heldSymbolKey(symbol: string): string {
  const key = symbol.trim().toUpperCase()
  return key === "ETH" ? "WETH" : key
}

/** A pair as markets and wallets compare it, whatever the order of its tokens: "USDC/WETH". */
export function pairKey(symbols: readonly string[]): string {
  return symbols.map(heldSymbolKey).sort().join("/")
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
