import { categorizeMarket } from "@/app/lib/markets/category"

export type LoopCategory = "stable" | "blue-chip" | "smart"

export const LOOP_ROUTED_DEBT_SYMBOL = "GHO"

export const LOOP_CATEGORIES: ReadonlyArray<{ id: LoopCategory; title: string }> = [
  { id: "stable", title: "Stable Leverage" },
  { id: "blue-chip", title: "Blue-chip Leverage" },
  { id: "smart", title: "Smart Leverage" },
]

const family = (symbol: string) => categorizeMarket(symbol)

function correlated(pair: readonly [string, string]) {
  const [a, b] = pair.map(family)
  return a === b && (a === "forex" || a === "eth" || a === "btc")
}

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
