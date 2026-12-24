/**
 * "For you" (P33): three cards, one per product (Lend, Borrow, Loop), each the best market for this wallet in that
 * product right now. Among the markets whose asset or LP the wallet holds, Lend and Loop offer the highest rate and
 * Borrow the lowest; with none held, the product's best market, preferring those deep enough for Hot markets. Lend and
 * Loop carry the Hot markets rail's numbers (its candidates), so the page never shows two figures
 * for one market; Borrow carries the borrow APR its action page quotes. A market whose icon is missing is never
 * offered. Notifications (points, swaps, confirmations) stay in the bell's panel, behind Show more.
 */

export type ForYouProduct = "lend" | "borrow" | "loop" | "umbrella"

/** The wallet's own cards, in order (the strip is then filled to three by `forYouFallbacks`). */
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
  /**
   * Borrow and Lend: what collateral risk premiums add to `ratePct` (percentage points), the green "+X%" beside it.
   * `ratePct` is the base rate, never the two together (a borrow costs, a deposit earns, base + premium).
   */
  premiumPct?: number
  tvlUsd: number
  held?: ForYouHeld
  /** Umbrella: the stake's own page, as the Hot markets rail links it. */
  href?: string
}

/** Borrow offers its cheapest market; Lend, Loop and Umbrella their best paying. */
const LOWEST_RATE_FIRST: Record<ForYouProduct, boolean> = { lend: false, borrow: true, loop: false, umbrella: false }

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
  // Ranked by the whole rate: what a borrow costs, what a deposit earns, its base rate and the premium on top.
  const total = (offer: ForYouOffer) => offer.ratePct + (offer.premiumPct ?? 0)
  const better = (left: ForYouOffer, right: ForYouOffer) =>
    (lowestFirst ? total(left) - total(right) : total(right) - total(left)) || right.tvlUsd - left.tvlUsd
  const tiers = [usable.filter((offer) => offer.held), usable.filter((offer) => offer.tvlUsd >= minTvlUsd), usable]
  for (const tier of tiers) {
    const best = [...tier].sort(better)[0]
    if (best) return best
  }
  return null
}

/**
 * C40 (Josue, 8 Dec 2026): For you always shows three cards, for every wallet, a new one included. The wallet's own
 * cards (the product offers above) come first; the strip is filled from these, in order. A card with no rate to quote
 * (a Loop or Umbrella market at 0%, which C31 never quotes) names its action where the rate would be.
 */
export type ForYouAction =
  /** Test funds from the faucet, for a wallet that holds nothing. */
  | { kind: "faucet" }
  /** A Loop with no rate to quote yet: its deepest market, or the Loop page when there is none. */
  | { kind: "loop"; marketId?: string; name?: string; iconSymbols: readonly string[] }
  /** An Umbrella stake with no rate to quote yet: its deepest stake, or the Umbrella page when there is none. */
  | { kind: "umbrella"; name?: string; iconSymbols: readonly string[]; href?: string }
  /** Reward points the wallet can redeem. */
  | { kind: "rewards"; points: number }
  /** A swap of the wallet's largest token, or of GHO when it holds none. */
  | { kind: "swap"; symbol: string; held?: { symbol: string; balance: number } }

/** A For you card: a product's market at its rate, or an action. */
export type ForYouCard = { kind: "offer"; offer: ForYouOffer } | { kind: "action"; action: ForYouAction }

/** The strip's length once the markets have loaded: always three. */
export const FOR_YOU_CARD_COUNT = 3

/** What a card is about: two cards on one topic (two Loops, two Umbrella stakes) never share the strip. */
export function forYouCardTopic(card: ForYouCard): string {
  return card.kind === "offer" ? card.offer.product : card.action.kind
}

/**
 * The strip: the wallet's own cards first, then the fallbacks in order, one card per topic, `count` in all. The
 * fallbacks always hold Loop, Umbrella and Swap, so the strip is never short.
 */
export function fillForYouCards(
  personal: readonly ForYouCard[],
  fallbacks: readonly ForYouCard[],
  count = FOR_YOU_CARD_COUNT,
): ForYouCard[] {
  const out: ForYouCard[] = []
  const topics = new Set<string>()
  for (const card of [...personal, ...fallbacks]) {
    if (out.length >= count) break
    const topic = forYouCardTopic(card)
    if (topics.has(topic)) continue
    topics.add(topic)
    out.push(card)
  }
  return out
}

/** The deepest market of `product` whose every icon exists, whatever its rate; null with none. */
export function deepestForYouMarket(
  offers: readonly ForYouOffer[],
  product: ForYouProduct,
  hasIcon: (symbol: string) => boolean,
): ForYouOffer | null {
  return (
    offers
      .filter((offer) => offer.product === product && offer.iconSymbols.length > 0 && offer.iconSymbols.every(hasIcon))
      .sort((left, right) => right.tvlUsd - left.tvlUsd)[0] ?? null
  )
}

/** What the wallet holds, as the fallbacks read it. */
export type ForYouWallet = {
  /** The wallet's liquid tokens, largest value first; null while its balances load. */
  holdings: readonly { symbol: string; balance: number; valueUsd: number }[] | null
  /** Points the wallet can redeem; undefined while they load. */
  availablePoints: number | undefined
  /** Whether this network has a faucet (the testnet's networks). */
  faucet: boolean
}

/** The token Swap names when the wallet holds none: GHO, the Hub's main asset. */
export const FOR_YOU_SWAP_DEFAULT = "GHO"

/**
 * The fallbacks, best first: test funds for an empty wallet (nothing else can be done without them), then Loop,
 * Umbrella (at its rate when it earns, else its action), points to redeem, and Swap. Loop, Umbrella and Swap are
 * always there.
 */
export function forYouFallbacks(
  offers: readonly ForYouOffer[],
  wallet: ForYouWallet,
  hasIcon: (symbol: string) => boolean,
  minTvlUsd: number,
): ForYouCard[] {
  const out: ForYouCard[] = []
  const holdings = wallet.holdings
  if (wallet.faucet && holdings !== null && holdings.every((holding) => !(holding.valueUsd > 0))) {
    out.push({ kind: "action", action: { kind: "faucet" } })
  }
  const loop = pickForYouOffer(offers, "loop", hasIcon, minTvlUsd)
  const loopMarket = loop ? null : deepestForYouMarket(offers, "loop", hasIcon)
  out.push(
    loop
      ? { kind: "offer", offer: loop }
      : {
          kind: "action",
          action: loopMarket
            ? { kind: "loop", marketId: loopMarket.marketId, name: loopMarket.name, iconSymbols: loopMarket.iconSymbols }
            : { kind: "loop", iconSymbols: [] },
        },
  )
  const umbrella = pickForYouOffer(offers, "umbrella", hasIcon, minTvlUsd)
  const stake = umbrella ? null : deepestForYouMarket(offers, "umbrella", hasIcon)
  out.push(
    umbrella
      ? { kind: "offer", offer: umbrella }
      : {
          kind: "action",
          action: stake
            ? { kind: "umbrella", name: stake.name, iconSymbols: stake.iconSymbols, ...(stake.href ? { href: stake.href } : {}) }
            : { kind: "umbrella", iconSymbols: [] },
        },
  )
  const points = wallet.availablePoints ?? 0
  if (points > 0) out.push({ kind: "action", action: { kind: "rewards", points } })
  const held = (holdings ?? []).find((holding) => holding.valueUsd > 0 && hasIcon(holding.symbol))
  out.push({
    kind: "action",
    action: held
      ? { kind: "swap", symbol: held.symbol, held: { symbol: held.symbol, balance: held.balance } }
      : { kind: "swap", symbol: FOR_YOU_SWAP_DEFAULT },
  })
  return out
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
