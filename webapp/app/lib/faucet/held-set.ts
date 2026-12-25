import "server-only"
import { keccak256, toHex, type Address } from "viem"
import { categorizeMarket } from "@/app/lib/markets/category"

/** The pick is a pure function of the wallet's address: a retry or a repeated request picks the same set, another wallet another one. */

export interface HeldGroup {
  readonly id: string
  readonly items: readonly string[]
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

export function tokenGroups(symbols: readonly string[], must: readonly string[]): HeldGroup[] {
  const groups = new Map<string, string[]>()
  for (const symbol of symbols) {
    const id = `tokens:${categorizeMarket(symbol)}`
    groups.set(id, [...(groups.get(id) ?? []), symbol])
  }
  return [...groups].map(([id, items]) => ({ id, items, must }))
}

export function loopDebtSymbol(pair: readonly [string, string]): string {
  const upper = pair.map((symbol) => symbol.toUpperCase())
  if (upper.includes("GHO") || categorizeMarket(pair[0]) !== categorizeMarket(pair[1])) return "GHO"
  return upper.includes("USDC") ? "USDC" : pair[0]
}
