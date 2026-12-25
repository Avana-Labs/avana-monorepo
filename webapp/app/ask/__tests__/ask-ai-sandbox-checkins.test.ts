import { describe, expect, it } from "vitest"
import { alreadyWatched, type SandboxCheckinRow } from "../ask-ai-sandbox-checkins"

const row = (over: Partial<SandboxCheckinRow> = {}): SandboxCheckinRow => ({
  id: "1",
  kind: "price",
  symbol: "eth",
  direction: "below",
  threshold: 1400,
  paused: false,
  description: "ETH price below $1400",
  ...over,
})

describe("a check-in the Sandbox already keeps", () => {
  const eth = { kind: "price", symbol: "ETH", direction: "below", threshold: 1400 } as const

  it("is not added a second time while it is on", () => {
    expect(alreadyWatched(eth, [row()])).toBe(true)
    expect(alreadyWatched(eth, [row({ paused: true })])).toBe(false)
    expect(alreadyWatched(eth, [row({ threshold: 1300 }), row({ direction: "above" }), row({ symbol: "wbtc" })])).toBe(false)
  })

  it("tells one position's health from the lowest of all", () => {
    const lowest = row({ kind: "health", symbol: undefined, threshold: 1.5, description: "Lowest health factor of all positions below 1.5" })
    const health = { kind: "health", direction: "below", threshold: 1.5 } as const
    expect(alreadyWatched(health, [lowest])).toBe(true)
    expect(alreadyWatched({ ...health, position: { product: "loop", marketId: "a", label: "USDC / GHO loop" } }, [lowest])).toBe(false)
  })
})
