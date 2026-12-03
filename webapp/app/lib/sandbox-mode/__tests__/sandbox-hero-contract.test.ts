import { getAddress } from "viem"
import { describe, expect, it } from "vitest"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { heroContractFromRows } from "@/app/lib/detail-page/hero-contract"
import { loopMarketSlug } from "@/app/lib/loop-system/data"
import { fetchSandboxLoopMarketDetail } from "@/app/lib/sandbox-mode/loop-detail-server"

/**
 * Every Sandbox detail page has the contract chip in its identity row (C13). The Borrow asset, Borrow market and Lend
 * heroes take it from their hydration's contract rows (`convex-detail.ts`); the Loop hero from its Multiply market's
 * rows. The Sandbox's addresses are simulated, so none links an explorer.
 */
describe("Sandbox detail heroes", () => {
  it.each([
    ["detailHydration:getBorrowAssetDetail", "aero-basic-stable:usdc", "Token"],
    ["detailHydration:getBorrowPoolDetail", "aero-basic-stable-eurc-usdc", "Pool"],
    ["detailHydration:getLendDetail", "aave", "Token"],
  ] as const)("%s (%s) gives the hero its contract", async (query, slug, label) => {
    const hydration = await resolveSnapshotQuery(query, { slug })
    const contract = heroContractFromRows(hydration.contractAddresses, label)
    expect(contract?.address).toMatch(/^0x[0-9a-fA-F]{40}$/)
    expect(contract?.explorerHref).toBeNull()
  })

  it("gives every Loop market's hero its vault", async () => {
    for (const record of MULTIPLY_MARKET_CATALOG) {
      const detail = await fetchSandboxLoopMarketDetail(loopMarketSlug(record.id, record.borrowAsset.symbol))
      const rows = await resolveSnapshotQuery("contractAddresses:listMultiplyAddresses", { marketSlug: record.id })
      const vault = rows.find((row: { salt: string }) => row.salt === "vault")
      expect(detail?.hero.contract, record.id).toEqual({ address: getAddress(vault.address), explorerHref: null })
    }
  }, 60_000)
})
