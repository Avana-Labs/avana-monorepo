import { writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { buildSandboxMarketAddresses, sandboxLoopSpokes } from "@sandbox/app/lib/sandbox-data/market-addresses"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { loopMarketSlug } from "@/app/lib/loop-system/data"
import { spokeSegment } from "@/convex/lib/marketPaths"
import { SANDBOX_MARKET_ADDRESSES } from "@/app/lib/market-address/sandbox-addresses"
import { knownMarketHref, marketIdAt, readableMarketHref } from "@/app/lib/market-address/book"

const built = buildSandboxMarketAddresses()

if (process.env.WRITE_SANDBOX_ADDRESSES === "1") {
  const target = fileURLToPath(new URL("../sandbox-addresses.ts", import.meta.url))
  const lines = built.map((entry) => `  { kind: "${entry.kind}", id: "${entry.id}", path: "${entry.path}" },`)
  writeFileSync(
    target,
    [
      "// Built from the Sandbox's market list by buildSandboxMarketAddresses (sandbox/app/lib/sandbox-data/market-addresses.ts);",
      "// its test fails when the two differ. Rewrite it with WRITE_SANDBOX_ADDRESSES=1 and that test.",
      'import type { MarketAddressEntry } from "./book"',
      "",
      "export const SANDBOX_MARKET_ADDRESSES: readonly MarketAddressEntry[] = [",
      ...lines,
      "]",
      "",
    ].join("\n"),
  )
}

describe("Sandbox market addresses", () => {
  it("are the ones the Sandbox market list gives", () => {
    expect(SANDBOX_MARKET_ADDRESSES).toEqual(built)
  })

  it("give every market of each kind its own address", () => {
    const count = (kind: string) => built.filter((entry) => entry.kind === kind).length
    expect([count("earn"), count("asset"), count("pool"), count("loop")]).toEqual([33, 73, 81, 20])
    for (const kind of ["earn", "asset", "pool", "loop"]) {
      const paths = built.filter((entry) => entry.kind === kind).map((entry) => entry.path)
      expect(new Set(paths).size).toBe(paths.length)
    }
  })

  it("read back to the market they name", () => {
    for (const entry of built) {
      expect(knownMarketHref(entry.kind, entry.id)).toBe(entry.path)
      expect(marketIdAt(entry.kind, entry.path)).toBe(entry.id)
    }
  })

  it("name each Loop market after a Spoke", () => {
    const loops = sandboxLoopSpokes()
    expect(loops).toHaveLength(20)
    for (const loop of loops) expect(loop.spoke.length).toBeGreaterThan(0)
  })

  it("name each Loop market after the Loop Spoke its page shows", async () => {
    let checked = 0
    for (const record of MULTIPLY_MARKET_CATALOG) {
      const id = loopMarketSlug(record.id, record.borrowAsset.symbol)
      const shown = (await resolveSnapshotQuery("loop:debtSpokeBySlug", { slug: record.id })) as { name: string } | null
      expect(shown?.name, id).toBeTruthy()
      const path = knownMarketHref("loop", id)
      expect(path?.split("/")[3], id).toBe(spokeSegment(shown!.name, "loop"))
      checked += 1
    }
    expect(checked).toBe(20)
  })

  it("replace the older link forms", () => {
    expect(readableMarketHref("/earn/assets/usdc")).toBe("/earn/sandbox/usdc")
    expect(readableMarketHref("/borrow/assets/uni-v3-stable:gho")).toBe("/borrow/sandbox/borrowable/uniswap-v3-stable/gho")
    expect(readableMarketHref("/borrow/collateral/uni-v3-bluechip-weth-usdc?tab=risk")).toBe(
      "/borrow/sandbox/collateral/uniswap-v3-blue-chip/weth-usdc?tab=risk",
    )
    expect(readableMarketHref("/loop/markets/eth-usdt--usdt?tab=overview")).toMatch(/^\/leverage\/sandbox\/[a-z0-9-]+\/eth-usdt\?borrow=usdt&tab=overview$/)
    expect(readableMarketHref("/borrow/collateral/not-a-market")).toBe("/borrow")
    expect(readableMarketHref("/portfolio")).toBe("/portfolio")
  })
})
