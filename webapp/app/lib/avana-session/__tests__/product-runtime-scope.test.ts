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
  it("opens the wallet session and the Loop markets on Loop pages, actions and the Portfolio only", async () => {
    const { resolveProductRuntimeScope } = await import("../product-runtime-scope")
    for (const path of ["/loop", "/loop/markets/usdc-usdt", "/actions/loop", "/actions/close", "/portfolio"]) {
      expect(resolveProductRuntimeScope(path)).toMatchObject({
        walletSession: true,
        loopMarkets: true,
        swapTransactions: false,
      })
    }
    expect(resolveProductRuntimeScope("/borrow").loopMarkets).toBe(false)
    expect(resolveProductRuntimeScope("/loopy").loopMarkets).toBe(false)
  })

  // /dashboard is the Portfolio's old address, rewritten to /portfolio: the page keeps that pathname.
  it("gives the Portfolio's old address the Portfolio's scope", async () => {
    const { resolveProductRuntimeScope } = await import("../product-runtime-scope")
    expect(resolveProductRuntimeScope("/dashboard")).toEqual(resolveProductRuntimeScope("/portfolio"))
    expect(resolveProductRuntimeScope("/portfolios").walletSession).toBe(false)
  })
})

// An action's address no longer names its product (/actions/deposit), so its sessions come from the address table.
describe("action page scope", () => {
  it.each(["chain", "sandbox"] as const)("gives every action page its product's scope (%s)", async (kind) => {
    const scopes =
      kind === "chain"
        ? await import("../product-runtime-scope")
        : await import("../../../../sandbox/app/lib/avana-session/product-runtime-scope")
    const { ACTION_ADDRESSES } = await import("@/app/lib/action-system/contracts")
    const PRODUCT_PAGES = { borrow: "/borrow", lend: "/earn", loop: "/loop", rewards: "/rewards" }
    for (const [word, { product }] of Object.entries(ACTION_ADDRESSES)) {
      expect(scopes.resolveProductRuntimeScope(`/actions/${word}`), word).toEqual(scopes.resolveProductRuntimeScope(PRODUCT_PAGES[product]))
    }
    expect((scopes.resolveProductRuntimeScope("/actions/unknown") as Record<string, boolean>).walletSession).toBe(false)
  })
})

describe("Receipt runtime scope", () => {
  it("opens the wallet session and the swap records on the receipt page", async () => {
    const { resolveProductRuntimeScope } = await import("../product-runtime-scope")
    expect(resolveProductRuntimeScope("/activity/sim-abc")).toMatchObject({
      walletSession: true,
      swapTransactions: true,
      loopMarkets: false,
    })
  })
})

// SQ8: the Portfolio's Earn tab reads the lend markets' snapshot APYs, the same rows the Earn page and the deposit form
// read; without them it fell back to the seed catalog (USDC 4.85% vs 4.58%).
describe("Portfolio lend market scope", () => {
  it.each(["chain", "sandbox"] as const)("hydrates the lend markets wherever the Earn page does (%s)", async (kind) => {
    const scopes =
      kind === "chain"
        ? await import("../product-runtime-scope")
        : await import("../../../../sandbox/app/lib/avana-session/product-runtime-scope")
    for (const path of ["/portfolio", "/dashboard", "/earn", "/earn/assets/usdc", "/actions/deposit"]) {
      expect((scopes.resolveProductRuntimeScope(path) as Record<string, boolean>).hydrateLendMarkets, path).toBe(true)
    }
  })
})

// AN-11: while the account panel is open, every page opens at least Portfolio's subscriptions (chain and Sandbox), so
// the panel's total and Activity read the same sessions everywhere; a closed panel leaves the route's scope alone.
describe("account panel scope", () => {
  const ROUTES = ["/portfolio", "/earn", "/umbrella", "/borrow", "/loop", "/actions/swap", "/rewards", "/", "/ask"]

  it.each(["chain", "sandbox"] as const)("widens every route to Portfolio's scope while the panel is open (%s)", async (kind) => {
    const scopes =
      kind === "chain"
        ? await import("../product-runtime-scope")
        : await import("../../../../sandbox/app/lib/avana-session/product-runtime-scope")
    const portfolio = scopes.resolveProductRuntimeScope("/portfolio") as Record<string, boolean>
    for (const route of ROUTES) {
      const own = scopes.resolveProductRuntimeScope(route) as Record<string, boolean>
      const open = scopes.withAccountPanelScope(scopes.resolveProductRuntimeScope(route) as never, true) as Record<
        string,
        boolean
      >
      for (const [key, on] of Object.entries(portfolio)) if (on) expect(open[key], `${route} ${key}`).toBe(true)
      for (const [key, on] of Object.entries(own)) if (on) expect(open[key], `${route} ${key}`).toBe(true)
      expect(scopes.withAccountPanelScope(scopes.resolveProductRuntimeScope(route) as never, false)).toEqual(own)
    }
  })

  it("is read by both session trees", async () => {
    const { readFileSync } = await import("node:fs")
    const { resolve } = await import("node:path")
    for (const file of [
      "../../../components/chain-session-tree.tsx",
      "../../../../sandbox/app/lib/avana-session/convex-avana-sessions-provider.tsx",
    ]) {
      expect(readFileSync(resolve(__dirname, file), "utf8")).toMatch(
        /withAccountPanelScope\(resolveProductRuntimeScope\(pathname\), useAccountPanelOpen\(\)\)/,
      )
    }
  })
})
