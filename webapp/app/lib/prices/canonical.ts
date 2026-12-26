import { priceKey } from "./format"

/** The SINGLE per-token USD basis every surface reads (lists, detail tiles, pool pair prices, swap catalog), so a token can never show two prices one click apart. */

let priceStore: Record<string, number> = {}

function normalizePrices(next: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [symbol, price] of Object.entries(next)) {
    if (Number.isFinite(price) && price > 0) out[symbol.toUpperCase()] = price
  }
  return out
}

const listeners = new Set<() => void>()

function samePrices(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

export function setCanonicalPrices(next: Record<string, number>): void {
  const normalized = normalizePrices(next)
  if (samePrices(priceStore, normalized)) return
  priceStore = normalized
  for (const listener of [...listeners]) listener()
}

/** Called after each change of the store, so a reader outside React (the Sandbox engine) follows the same prices. */
export function subscribeCanonicalPrices(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Empty the store (used by test setup to prevent cross-test leakage). */
export function resetCanonicalPrices(): void {
  priceStore = {}
}

/** USD price for a symbol, or `undefined` when the live snapshot does not cover it. Deliberately strict (no `?? */
export function canonicalPriceUsd(symbol: string): number | undefined {
  if (!symbol) return undefined
  return priceStore[symbol.toUpperCase()]
}

export function canonicalPriceMap(): Record<string, number> {
  const map: Record<string, number> = {}
  for (const [symbol, priceUsd] of Object.entries(priceStore)) {
    map[priceKey(symbol)] = priceUsd
  }
  return map
}
