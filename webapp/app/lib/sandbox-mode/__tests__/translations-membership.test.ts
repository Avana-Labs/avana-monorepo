import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { tenureDiscountBps } from "@/convex/lib/fees"
import { SANDBOX_TRANSLATIONS } from "../translations"

const membership = SANDBOX_TRANSLATIONS["wallet/membership:get"]!
const ctx = (stateJson: string | null, hasEngine = true) => ({
  hasEngine,
  read: async () => (stateJson == null ? null : { stateJson }),
})

const NOW = Date.UTC(2026, 11, 3, 12)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
})

describe("Sandbox wallet/membership:get", () => {
  it("dates Member since from the wallet's first Sandbox visit", async () => {
    const at = Date.UTC(2026, 10, 3)
    expect(await membership({ wallet: "0xabc" }, ctx(JSON.stringify({ firstLoginAt: at })))).toMatchObject({ sinceMs: at })
  })

  // C2: the Wallet card's Fee discount shows a real figure in the Sandbox, worked out as services/convex does.
  it("gives the tenure discount of that membership, 0 bps for a new member", async () => {
    const longAgo = NOW - 400 * 86_400_000
    expect(await membership({ wallet: "0xabc" }, ctx(JSON.stringify({ firstLoginAt: longAgo })))).toEqual({
      sinceMs: longAgo,
      discountBps: tenureDiscountBps(longAgo, NOW),
    })
    expect(await membership({ wallet: "0xabc" }, ctx(JSON.stringify({ firstLoginAt: NOW - 60_000 })))).toEqual({
      sinceMs: NOW - 60_000,
      discountBps: 0,
    })
  })

  it("has no membership before a first visit, or on the server", async () => {
    expect(await membership({ wallet: "0xabc" }, ctx(JSON.stringify({})))).toBeNull()
    expect(await membership({ wallet: "0xabc" }, ctx(null))).toBeNull()
    expect(await membership({ wallet: "0xabc" }, ctx(JSON.stringify({ firstLoginAt: 1 }), false))).toBeNull()
  })
})
