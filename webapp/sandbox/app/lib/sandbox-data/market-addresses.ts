import seed from "./engine-seed.json"
import { LOOP_SPOKE_NAMES } from "./hub-spoke-ledger"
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

function spokeLabel(spokeId: string | undefined): string {
  return BORROW_SPOKES.find((spoke) => spoke.id === spokeId)?.label ?? spokeId ?? "spoke"
}

export type SandboxLoopSpoke = { loopId: string; spoke: string }

/**
 * The Spoke each Sandbox Loop market borrows through, the one its page names: its family's Loop Spoke on Uniswap v4
 * with the LoopHook (hub-spoke-ledger.ts), never the Borrow Spoke of a plain pool of the same pair.
 */
export function sandboxLoopSpokes(): SandboxLoopSpoke[] {
  return MULTIPLY_MARKET_CATALOG.map((record) => ({
    loopId: loopMarketSlug(record.id, record.borrowAsset.symbol),
    spoke: LOOP_SPOKE_NAMES[sandboxLoopCategory(record.collateralAsset.symbol, record.borrowAsset.symbol)],
  }))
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
  const spokes = new Map(sandboxLoopSpokes().map((entry) => [entry.loopId, entry.spoke]))
  for (const record of MULTIPLY_MARKET_CATALOG) {
    const id = loopMarketSlug(record.id, record.borrowAsset.symbol)
    const base = marketPath.loop(SANDBOX_NETWORK, spokeSegment(spokes.get(id)!, "loop"), pairSegment([record.collateralAsset.symbol, record.borrowAsset.symbol]))
    out.push({ kind: "loop", id, path: loopPathWithDebt(base, record.borrowAsset.symbol) })
  }
  return out
}
