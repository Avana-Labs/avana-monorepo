import { describe, expect, it } from "vitest"

describe("market snapshot hydrator price source", () => {
  it("does not open a duplicate getPriceSnapshot subscription", async () => {
    const { readFileSync } = await import("node:fs")
    const { resolve } = await import("node:path")
    const source = readFileSync(resolve(__dirname, "../convex-market-snapshot-hydrators.tsx"), "utf8")
    expect(source).not.toMatch(/api\.prices\./)
    expect(source).toMatch(/usePriceFor/)
    expect(source).toMatch(/scope\.marketSnapshots \? \{\} : "skip"/)
  })
})

describe("Loop runtime scope", () => {
  it("opens the wallet session and the Loop markets on Loop pages, actions and the Dashboard only", async () => {
    const { resolveProductRuntimeScope } = await import("../product-runtime-scope")
    for (const path of ["/loop", "/loop/markets/usdc-usdt", "/actions/loop/loop", "/actions/loop/close", "/dashboard"]) {
      expect(resolveProductRuntimeScope(path)).toMatchObject({
        walletSession: true,
        loopMarkets: true,
        swapTransactions: false,
      })
    }
    expect(resolveProductRuntimeScope("/borrow").loopMarkets).toBe(false)
    expect(resolveProductRuntimeScope("/loopy").loopMarkets).toBe(false)
  })

  it("gives the Portfolio under review the Dashboard's scope", async () => {
    const { resolveProductRuntimeScope } = await import("../product-runtime-scope")
    expect(resolveProductRuntimeScope("/portfolio-2")).toEqual(resolveProductRuntimeScope("/dashboard"))
    expect(resolveProductRuntimeScope("/portfolio-20").walletSession).toBe(false)
  })
})

describe("Sandbox receipt runtime scope", () => {
  it("opens the wallet session and the swap records on the Sandbox receipt page", async () => {
    const { resolveProductRuntimeScope } = await import("../product-runtime-scope")
    expect(resolveProductRuntimeScope("/sandbox/transactions/sim-abc")).toMatchObject({
      walletSession: true,
      swapTransactions: true,
      loopMarkets: false,
    })
  })
})
