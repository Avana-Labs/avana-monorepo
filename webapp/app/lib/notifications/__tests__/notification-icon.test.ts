import { describe, expect, it } from "vitest"
import { resolveNotificationIcon } from "@/app/lib/notifications/notification-icon"

/** Rows as the backends write them: the Sandbox engine names tokens in the body, services/convex writes sentences. */
const row = (kind: string, category: string, body: string) => ({ kind, category, body })

describe("resolveNotificationIcon", () => {
  it("shows a Lend supply's token", () => {
    expect(resolveNotificationIcon(row("tx", "earn", "USDT · $1,000.00"))).toEqual({ symbols: ["USDT"], badge: null })
  })

  it("shows a Loop's two tokens", () => {
    expect(resolveNotificationIcon(row("tx", "loop", "AAVE / GHO · 1.5×"))).toEqual({ symbols: ["AAVE", "GHO"], badge: null })
  })

  it("shows both sides of a filled swap", () => {
    expect(resolveNotificationIcon(row("tx", "earn", "2,500 USDC → 2,497.10 USDT"))).toEqual({
      symbols: ["USDC", "USDT"],
      badge: null,
    })
  })

  it("shows the rewards token for Rewards", () => {
    expect(resolveNotificationIcon(row("tx", "rewards", "120 AVA"))).toEqual({ symbols: ["AVA"], badge: null })
    expect(resolveNotificationIcon(row("rewards-ready", "rewards", "From your Lend, Borrow and Loop activity"))).toEqual({
      symbols: ["AVA"],
      badge: null,
    })
  })

  it("shows a borrow's debt token and a pledge's pool", () => {
    expect(resolveNotificationIcon(row("tx", "borrow", "GHO · WETH / USDC · $2,000.00")).symbols).toEqual(["GHO"])
    expect(resolveNotificationIcon(row("tx", "borrow", "WETH / USDC · $8,000.00")).symbols).toEqual(["WETH", "USDC"])
  })

  it("keeps an amber badge on a low-health alert and a red one on liquidation risk, liquidations and failures", () => {
    expect(resolveNotificationIcon(row("health", "positions", "AAVE / GHO · 1.32"))).toEqual({
      symbols: ["AAVE", "GHO"],
      badge: "warning",
    })
    expect(resolveNotificationIcon(row("liquidation-risk", "positions", "AAVE / GHO · 1.03")).badge).toBe("danger")
    expect(resolveNotificationIcon(row("liquidation", "positions", "WETH / USDC · $500.00")).badge).toBe("danger")
    expect(resolveNotificationIcon(row("tx-failed", "earn", "USDC · $10.00"))).toEqual({ symbols: ["USDC"], badge: "danger" })
  })

  it("shows the venue's logo on a venue-wide health alert", () => {
    expect(resolveNotificationIcon(row("health", "positions", "Uniswap v3 Stable LPs · 1.41"))).toEqual({
      symbols: ["UNI"],
      badge: "warning",
    })
    expect(resolveNotificationIcon(row("health", "positions", "Balancer Weighted LPs · 1.41")).symbols).toEqual(["BAL"])
  })

  it("names no token from a sentence, so the caller shows the category glyph", () => {
    expect(resolveNotificationIcon(row("tx", "earn", "Your supply to Lend is confirmed on chain."))).toEqual({
      symbols: [],
      badge: null,
    })
    // A word that merely contains a venue's letters is not that venue.
    expect(resolveNotificationIcon(row("tx", "earn", "Community update")).symbols).toEqual([])
  })
})
