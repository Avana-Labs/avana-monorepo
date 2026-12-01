import { categorizeMarket } from "@/app/lib/markets/category"

/**
 * Loop categories, from the market data:
 * - Stable Loops: a stable-pair LP borrowing GHO.
 * - Blue-chip Loops: an ETH- or BTC-pair LP borrowing GHO.
 * - Smart Loops: a correlated pair borrowing one of its own tokens, so the debt keeps the collateral's price.
 */
export type LoopCategory = "stable" | "blue-chip" | "smart"

/** The debt Loop borrows outside the pool's own tokens; the executor routes it into both tokens. */
export const LOOP_ROUTED_DEBT_SYMBOL = "GHO"

/** The categories in table order, with their English titles and one-line descriptions (translated at render). */
export const LOOP_CATEGORIES: ReadonlyArray<{ id: LoopCategory; title: string; description: string }> = [
  { id: "stable", title: "Stable Loops", description: "A stable-pair LP as collateral, borrowing GHO." },
  { id: "blue-chip", title: "Blue-chip Loops", description: "An ETH or BTC pair LP as collateral, borrowing GHO." },
  {
    id: "smart",
    title: "Smart Loops",
    description: "A correlated pair borrowing one of its own tokens, so the debt keeps the collateral's price.",
  },
]

const family = (symbol: string) => categorizeMarket(symbol)

/** The pool's two legs share one price family (stable/stable, ETH/ETH, BTC/BTC). */
function correlated(pair: readonly [string, string]) {
  const [a, b] = pair.map(family)
  return a === b && (a === "forex" || a === "eth" || a === "btc")
}

/** A Loop market's category; null when it fits none of the three (it then lists after them). */
export function loopCategoryOf(pair: readonly [string, string], debtSymbol: string): LoopCategory | null {
  const debt = debtSymbol.toUpperCase()
  const families = pair.map(family)
  if (debt === LOOP_ROUTED_DEBT_SYMBOL) {
    if (families.every((entry) => entry === "forex")) return "stable"
    if (families.some((entry) => entry === "eth" || entry === "btc")) return "blue-chip"
    return null
  }
  const ownToken = pair.some((symbol) => symbol.toUpperCase() === debt)
  return ownToken && correlated(pair) ? "smart" : null
}
