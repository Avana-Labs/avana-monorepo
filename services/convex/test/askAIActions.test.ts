import { describe, expect, it } from "vitest"
import { crossed, describeCheckin } from "../convex/askAICheckins"
import { proposeAction, proposeSwap } from "../convex/lib/askAI/actionTools"

describe("Ask AI proposals", () => {
  it("returns intent only for a real product action", () => {
    const out = proposeAction({ product: "lend", kind: "deposit", assetId: "usdc", amount: "100" })
    expect(out).toEqual({ proposed: true, type: "action", product: "lend", kind: "deposit", assetId: "usdc", amount: "100", confirm: "wallet" })
    expect(JSON.stringify(out)).not.toMatch(/0x/)
  })
  it("refuses an action the product does not have", () => {
    expect(proposeAction({ product: "lend", kind: "borrow" })).toMatchObject({ proposed: false })
  })
  it("refuses a swap to the same token", () => {
    expect(proposeSwap({ from: "ETH", to: "eth" })).toMatchObject({ proposed: false })
    expect(proposeSwap({ from: "eth", to: "usdc", amount: "0.5" })).toMatchObject({ proposed: true, type: "swap" })
  })

  it("refuses a swap to a token Avana does not list", () => {
    expect(proposeSwap({ from: "usdc", to: "doge", amount: "10" })).toMatchObject({
      proposed: false,
      message: "DOGE is not available to swap on Avana.",
    })
  })
})

describe("Ask AI check-ins", () => {
  it("crosses in the watched direction only", () => {
    expect(crossed({ direction: "below", threshold: 1.5 }, 1.4)).toBe(true)
    expect(crossed({ direction: "below", threshold: 1.5 }, 1.6)).toBe(false)
    expect(crossed({ direction: "above", threshold: 3000 }, 3001)).toBe(true)
  })
  it("describes a watch in plain words", () => {
    expect(describeCheckin({ kind: "price", symbol: "eth", direction: "above", threshold: 3000 })).toBe("ETH price above $3000")
    expect(describeCheckin({ kind: "health", direction: "below", threshold: 1.5 })).toBe("Lowest health factor of all positions below 1.5")
  })
})
