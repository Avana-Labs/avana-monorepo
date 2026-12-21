import "server-only"
import { keccak256, toHex, type Address } from "viem"
import { categorizeMarket } from "@/app/lib/markets/category"

/**
 * Which tokens and LPs a wallet's grant holds: about half of every group (a Borrow section's pairs, the stablecoins, the
 * ETH tokens…), so its Earn, Borrow and Loop pages show held and not held rows side by side (S7-44). The pick is a pure
 * function of the wallet's address: a retry or a repeated request picks the same set, another wallet another one.
 */

export interface HeldGroup {
  readonly id: string
  readonly items: readonly string[]
  /** Items every wallet holds; they count towards the group's half. */
  readonly must?: readonly string[]
}

const rank = (wallet: Address, key: string) => keccak256(toHex(`${wallet.toLowerCase()}:${key}`))

/** How many of `n` items are held: half; of an odd number, the lower or the upper half by the address; never none. */
function heldCount(wallet: Address, group: HeldGroup): number {
  const n = group.items.length
  if (n % 2 === 0) return n / 2
  const up = BigInt(rank(wallet, `count:${group.id}`)) % 2n === 1n
  return Math.max(1, Math.floor(n / 2) + (up ? 1 : 0))
}

/** The held items of every group, by group id, each in the group's own order. */
export function heldSet(wallet: Address, groups: readonly HeldGroup[]): Map<string, string[]> {
  return new Map(
    groups.map((group) => {
      const items = [...new Set(group.items)]
      const must = items.filter((item) => group.must?.includes(item))
      const ranked = items
        .filter((item) => !must.includes(item))
        .map((item) => ({ item, at: rank(wallet, `${group.id}:${item}`) }))
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
        .map(({ item }) => item)
      const held = new Set([...must, ...ranked.slice(0, Math.max(0, heldCount(wallet, { ...group, items }) - must.length))])
      return [group.id, items.filter((item) => held.has(item))]
    }),
  )
}

/** The token lines as the Earn page groups them: stablecoins, ETH-based, BTC-based and the rest. */
export function tokenGroups(symbols: readonly string[], must: readonly string[]): HeldGroup[] {
  const groups = new Map<string, string[]>()
  for (const symbol of symbols) {
    const id = `tokens:${categorizeMarket(symbol)}`
    groups.set(id, [...(groups.get(id) ?? []), symbol])
  }
  return [...groups].map(([id, items]) => ({ id, items, must }))
}

/**
 * The token a Loop on `pair` borrows (loop-system/categories.ts): GHO for a pair with GHO in it or of two price
 * families; USDC for a stable pair. A wallet that holds the LP needs it, since the loop's fee is paid in it.
 */
export function loopDebtSymbol(pair: readonly [string, string]): string {
  const upper = pair.map((symbol) => symbol.toUpperCase())
  if (upper.includes("GHO") || categorizeMarket(pair[0]) !== categorizeMarket(pair[1])) return "GHO"
  return upper.includes("USDC") ? "USDC" : pair[0]
}
