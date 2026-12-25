export const BORROW_SECTION_RANKING: ReadonlyArray<{ dex: string; protocols: readonly string[] }> = [
  { dex: "Uniswap", protocols: ["Uniswap v4", "Uniswap v3", "Uniswap v2"] },
  { dex: "Aerodrome", protocols: ["Aerodrome Slipstream", "Aerodrome Concentrated", "Aerodrome Basic"] },
]

export const BORROW_POOL_TYPE_RANKING: readonly RegExp[] = [/\bstable\b/i, /\b(volatile|blue[- ]chip)\b/i]

const startsWith = (label: string, prefix: string) => label.toLowerCase().startsWith(prefix.toLowerCase())

function versionOf(label: string) {
  const match = /\bv(\d+)\b/i.exec(label)
  return match ? Number(match[1]) : 0
}

export function borrowSectionRank(label: string): [number, number, number] {
  const name = label.trim()
  const dexIndex = BORROW_SECTION_RANKING.findIndex((entry) => startsWith(name, entry.dex))
  const dex = dexIndex < 0 ? BORROW_SECTION_RANKING.length : dexIndex
  const protocols = dexIndex < 0 ? [] : BORROW_SECTION_RANKING[dexIndex]!.protocols
  const protocolIndex = protocols.findIndex((protocol) => startsWith(name, protocol))
  const protocol = protocolIndex >= 0 ? protocolIndex : protocols.length + 1_000 - versionOf(name)
  const typeIndex = BORROW_POOL_TYPE_RANKING.findIndex((pattern) => pattern.test(name))
  const type = typeIndex < 0 ? BORROW_POOL_TYPE_RANKING.length : typeIndex
  return [dex, protocol, type]
}

const dexNameOf = (label: string) => label.trim().split(/\s+/)[0]?.toLowerCase() ?? ""

export function compareBorrowSections(a: string, b: string): number {
  const [ra, rb] = [borrowSectionRank(a), borrowSectionRank(b)]
  if (ra[0] !== rb[0]) return ra[0] - rb[0]
  if (ra[0] === BORROW_SECTION_RANKING.length) {
    const byDex = dexNameOf(a).localeCompare(dexNameOf(b))
    if (byDex !== 0) return byDex
  }
  return ra[1] - rb[1] || ra[2] - rb[2]
}
