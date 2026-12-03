import type { TopHolder } from "@/app/components/detail-page/top-holders"

/**
 * Sandbox: a market's simulated top holders. Deterministic per slug, with a long-tailed share
 * distribution (a few whales, then a tail) that sums to the market's total, and recent activity
 * times spread over the last months.
 */

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function sequence(seed: number) {
  let state = seed || 1
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822519) >>> 0
    state = Math.imul(state ^ (state >>> 13), 3266489917) >>> 0
    return ((state ^ (state >>> 16)) >>> 0) / 4294967296
  }
}

const ACTIVITY_SPREAD_SECONDS = [
  3_600, 6 * 3_600, 86_400, 3 * 86_400, 7 * 86_400, 14 * 86_400, 30 * 86_400, 60 * 86_400, 150 * 86_400,
]

export function sandboxTopHolders({
  slug,
  totalUsd,
  priceUsd,
  count = 30,
  nowSeconds,
  leverage,
}: {
  slug: string
  /** The market's total (TVL, deposits, borrows) the shares split. */
  totalUsd: number
  /** Token price for token amounts; omit for USD-only positions. */
  priceUsd?: number
  count?: number
  nowSeconds: number
  /** Loop markets: positions carry a leverage between 1.2x and this maximum. */
  leverage?: { max: number }
}): TopHolder[] {
  if (!(totalUsd > 0)) return []
  const next = sequence(hash(slug))
  // Long tail: weights fall off like a power law with some noise.
  const weights = Array.from({ length: count }, (_, index) => (1 / Math.pow(index + 1, 1.15)) * (0.75 + next() * 0.5))
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0)
  return weights.map((weight, index) => {
    const valueUsd = (weight / weightSum) * totalUsd
    let address = "0x"
    while (address.length < 42) address += Math.floor(next() * 16).toString(16)
    const spread = ACTIVITY_SPREAD_SECONDS[Math.floor(next() * ACTIVITY_SPREAD_SECONDS.length)] ?? 86_400
    return {
      address,
      amount: priceUsd && priceUsd > 0 ? valueUsd / priceUsd : null,
      valueUsd,
      lastActivityAt: nowSeconds - Math.floor(spread * (0.4 + next() * 0.6)) - index * 37,
      ...(leverage ? { leverage: 1.2 + next() * Math.max(0, leverage.max - 1.2) } : {}),
    }
  })
}
