import { afterEach, describe, expect, it, vi } from "vitest"
import { searchBorrowAssets } from "@/app/components/search-command"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import type { BorrowableAsset } from "@/app/lib/borrow-market-rows"

/**
 * E1 (a repeat): search "GHO" on Sandbox listed 12 of the 17 rows Borrow → Borrowable lists. Search dropped
 * every Solana Spoke (Meteora DAMM V2, Meteora DLMM, Orca Stablecoins, PumpSwap, Raydium Concentrated) and keyed rows
 * by their figures. The rows are read here as the Borrow page reads them (the Sandbox snapshot).
 */
const SOLANA_GHO_SPOKES = ["meteora-damm-v2", "meteora-dlmm", "orca-stable", "pumpswap", "raydium-clmm"]

// Each test loads the Borrow page's server code cold, which takes longer than 5 s on a busy machine.
describe("search lists every Borrow → Borrowable row", { timeout: 30_000 }, () => {
  const countOf = (assets: readonly BorrowableAsset[], symbol: string) =>
    assets.filter((asset) => asset.symbol.toUpperCase() === symbol).length

  afterEach(() => vi.unstubAllEnvs())

  it("Sandbox: GHO, USDC and WETH have as many borrow rows in search as on the Borrowable tab", async () => {
    // A Sandbox request: with the rollout on and no request cookie, the server reads the Sandbox snapshot.
    vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
    const { borrowableAssets, poolCatalog } = await fetchBorrowPage()
    // The Borrowable tab lists the assets of every Spoke that has a pool (borrow-workspace.tsx): here, all of them.
    const spokesWithPools = new Set(poolCatalog.map((pool) => String(pool.spoke).toLowerCase()))
    expect(borrowableAssets.every((asset) => spokesWithPools.has(asset.spokeId.toLowerCase()))).toBe(true)
    const listed = searchBorrowAssets(borrowableAssets)
    expect(countOf(borrowableAssets, "GHO")).toBe(17)
    for (const symbol of ["GHO", "USDC", "WETH"]) {
      expect([symbol, countOf(listed, symbol)]).toEqual([symbol, countOf(borrowableAssets, symbol)])
    }
    expect(listed).toHaveLength(borrowableAssets.length)
    // The five Spokes the old filter hid.
    const ghoSpokes = listed.filter((asset) => asset.symbol === "GHO").map((asset) => asset.spokeId)
    expect(ghoSpokes).toEqual(expect.arrayContaining(SOLANA_GHO_SPOKES))
  })

  it("keeps two Spokes' rows whose figures are equal, and drops only a repeated id", () => {
    const row = (id: string, spokeId: string) =>
      ({ id, spokeId, symbol: "USDC", subtitle: "", availableUsd: 100, borrowApr: 5 }) as BorrowableAsset
    const listed = searchBorrowAssets([row("a:usdc", "a"), row("b:usdc", "b"), row("a:usdc", "a")])
    expect(listed.map((asset) => asset.id)).toEqual(["a:usdc", "b:usdc"])
  })
})
