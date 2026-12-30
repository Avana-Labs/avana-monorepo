import { loopPathWithDebt, marketPath, networkSegment, pairSegment, spokeSegment, withFeeTierWhereShared } from "@/convex/lib/marketPaths"
import type { MarketAddressEntry } from "./book"

/** The fields of a chain's market list row an address is built from (`markets.listMarketSnapshots`). */
export type ChainSnapshotRow = {
  scope: string
  slug: string
  chainId: number
  symbol?: string
  spokeId?: string
  spokeName?: string
  path?: string
}

/** A chain Loop market as the app lists it (`loopMarketsFromRows`). */
export type ChainLoopMarket = {
  id: string
  chainId: number
  poolSlug: string
  token0: { symbol: string }
  token1: { symbol: string }
  debt: { symbol: string }
}

/**
 * A chain's market addresses. A row's own `path` (the backend's) is used when present; a row from a backend that does
 * not send one yet gets the same address built here from its Spoke name and symbols.
 */
export function chainMarketAddresses(
  rows: readonly ChainSnapshotRow[],
  loops: readonly ChainLoopMarket[] = [],
  loopPaths: ReadonlyMap<string, string> = new Map(),
  feeTiers: ReadonlyMap<string, string> = new Map(),
): MarketAddressEntry[] {
  const spokeNames = new Map<string, string>()
  for (const row of rows) if (row.scope === "pool" && row.spokeId && row.spokeName) spokeNames.set(`${row.chainId}:${row.spokeId.toLowerCase()}`, row.spokeName)
  const spokeName = (row: ChainSnapshotRow) => row.spokeName ?? spokeNames.get(`${row.chainId}:${(row.spokeId ?? "").toLowerCase()}`)
  const out: MarketAddressEntry[] = []
  const pools = new Map<string, ChainSnapshotRow>()
  for (const row of rows) {
    const network = networkSegment(row.chainId)
    if (row.scope === "lend" && (row.path || row.symbol)) {
      out.push({ kind: "earn", id: row.slug, path: row.path ?? marketPath.earn(network, row.symbol!) })
    } else if (row.scope === "asset" && (row.path || row.symbol)) {
      const spoke = spokeName(row) ?? `spoke-${(row.spokeId ?? "").slice(2, 8).toLowerCase()}`
      out.push({ kind: "asset", id: row.slug, path: row.path ?? marketPath.asset(network, spokeSegment(spoke, "borrow"), row.symbol!) })
    } else if (row.scope === "pool" && (row.path || row.symbol)) {
      pools.set(row.slug, row)
      out.push({
        kind: "pool",
        id: row.slug,
        path: row.path ?? marketPath.pool(network, spokeSegment(spokeName(row) ?? "spoke", "borrow"), pairSegment(row.symbol!)),
      })
    }
  }
  const loopEntries: (MarketAddressEntry & { feeTier?: string })[] = []
  for (const loop of loops) {
    const pool = pools.get(loop.poolSlug)
    // A backend from before the Leverage page's move still sends its old `/loop/…` address.
    const base =
      loopPaths.get(loop.poolSlug)?.replace(/^\/loop\//, "/leverage/") ??
      marketPath.loop(
        networkSegment(loop.chainId),
        spokeSegment((pool && spokeName(pool)) ?? "loop", "loop"),
        pairSegment([loop.token0.symbol, loop.token1.symbol]),
      )
    const feeTier = feeTiers.get(loop.poolSlug)
    loopEntries.push({ kind: "loop", id: loop.id, path: loopPathWithDebt(base, loop.debt.symbol), ...(feeTier ? { feeTier } : {}) })
  }
  // Pools of one pair on one Spoke at different fee tiers end with their tier (`withFeeTierWhereShared`).
  const tiered = (entries: readonly (MarketAddressEntry & { feeTier?: string })[]) =>
    withFeeTierWhereShared(entries).map(({ kind, id, path }) => ({ kind, id, path }))
  const poolEntries = out.filter((entry) => entry.kind === "pool").map((entry) => ({ ...entry, ...(feeTiers.get(entry.id) ? { feeTier: feeTiers.get(entry.id)! } : {}) }))
  return [...out.filter((entry) => entry.kind !== "pool"), ...tiered(poolEntries), ...tiered(loopEntries)]
}

/** Addresses two different markets of one kind share: each with the ids that share it. */
export function sharedMarketAddresses(entries: readonly MarketAddressEntry[]): { kind: string; path: string; ids: string[] }[] {
  const groups = new Map<string, string[]>()
  for (const entry of entries) {
    const key = `${entry.kind} ${entry.path}`
    groups.set(key, [...(groups.get(key) ?? []), entry.id])
  }
  return [...groups.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([key, ids]) => ({ kind: key.split(" ")[0]!, path: key.split(" ")[1]!, ids }))
}
