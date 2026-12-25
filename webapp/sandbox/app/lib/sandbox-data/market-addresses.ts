import seed from "./engine-seed.json"
import { poolPairKey } from "./pool-fee-aprs"
import { BORROW_SPOKES } from "@sandbox/app/lib/borrow-sim"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { sandboxLoopCategory } from "@/app/lib/sandbox-mode/loop-markets"
import { loopMarketSlug } from "@/app/lib/loop-system/data"
import {
  SANDBOX_NETWORK,
  loopPathWithDebt,
  marketPath,
  pairSegment,
  spokeSegment,
} from "@/convex/lib/marketPaths"
import type { MarketAddressEntry } from "@/app/lib/market-address/book"

type SeedRow = { scope: string; slug: string; symbol?: string; spokeId?: string; chainId?: number }

/** The Spoke a Loop market is named after when the Sandbox lists no pool of its pair: its category's Loop Spoke. */
export const SANDBOX_LOOP_CATEGORY_SPOKES: Readonly<Record<string, string>> = {
  stable: "Uniswap v4 Loop Stable",
  "blue-chip": "Uniswap v4 Loop Blue-Chip",
  smart: "Uniswap v4 Loop Smart",
}

/** The Ethereum chain the Sandbox Loop markets and their fee table describe. */
const LOOP_CHAIN_ID = 1

function spokeLabel(spokeId: string | undefined): string {
  return BORROW_SPOKES.find((spoke) => spoke.id === spokeId)?.label ?? spokeId ?? "spoke"
}

export type SandboxLoopSpoke = { loopId: string; spoke: string; pool: string | null }

/**
 * The pool a Sandbox Loop market loops: its pair's Ethereum pool, the Uniswap v3 one first (the pool whose fee APR the
 * Loop market quotes, `poolFeeAprShare`), else the first Ethereum pool of the pair; null when the Sandbox lists none.
 */
export function sandboxLoopPools(rows: readonly SeedRow[] = seed.markets as SeedRow[]): SandboxLoopSpoke[] {
  const pools = rows.filter((row) => row.scope === "pool" && row.chainId === LOOP_CHAIN_ID && row.symbol)
  return MULTIPLY_MARKET_CATALOG.map((record) => {
    const key = poolPairKey(record.collateralAsset.symbol, record.borrowAsset.symbol)
    const pair = pools.filter((row) => {
      const [a, b, ...rest] = row.symbol!.split("/")
      return rest.length === 0 && a && b && poolPairKey(a, b) === key
    })
    const pool = pair.find((row) => row.spokeId?.startsWith("uni-v3")) ?? pair[0] ?? null
    const category = sandboxLoopCategory(record.collateralAsset.symbol, record.borrowAsset.symbol)
    return {
      loopId: loopMarketSlug(record.id, record.borrowAsset.symbol),
      spoke: pool ? spokeLabel(pool.spokeId) : SANDBOX_LOOP_CATEGORY_SPOKES[category]!,
      pool: pool?.slug ?? null,
    }
  })
}

/** Every Sandbox market's page address, from the Sandbox's own market list. */
export function buildSandboxMarketAddresses(rows: readonly SeedRow[] = seed.markets as SeedRow[]): MarketAddressEntry[] {
  const out: MarketAddressEntry[] = []
  for (const row of rows) {
    if (row.scope === "lend") out.push({ kind: "earn", id: row.slug, path: marketPath.earn(SANDBOX_NETWORK, row.slug) })
    else if (row.scope === "asset" && row.symbol)
      out.push({ kind: "asset", id: row.slug, path: marketPath.asset(SANDBOX_NETWORK, spokeSegment(spokeLabel(row.spokeId), "borrow"), row.symbol) })
    else if (row.scope === "pool" && row.symbol)
      out.push({ kind: "pool", id: row.slug, path: marketPath.pool(SANDBOX_NETWORK, spokeSegment(spokeLabel(row.spokeId), "borrow"), pairSegment(row.symbol)) })
  }
  const spokes = new Map(sandboxLoopPools(rows).map((entry) => [entry.loopId, entry.spoke]))
  for (const record of MULTIPLY_MARKET_CATALOG) {
    const id = loopMarketSlug(record.id, record.borrowAsset.symbol)
    const base = marketPath.loop(SANDBOX_NETWORK, spokeSegment(spokes.get(id)!, "loop"), pairSegment([record.collateralAsset.symbol, record.borrowAsset.symbol]))
    out.push({ kind: "loop", id, path: loopPathWithDebt(base, record.borrowAsset.symbol) })
  }
  return out
}
