import { describe, expect, it } from "vitest"
import { SANDBOX_TRANSLATIONS } from "../translations"

const membership = SANDBOX_TRANSLATIONS["wallet/membership:get"]!
const ctx = (stateJson: string | null, hasEngine = true) => ({
  hasEngine,
  read: async () => (stateJson == null ? null : { stateJson }),
})

describe("Sandbox wallet/membership:get", () => {
  it("dates Member since from the wallet's first Sandbox visit", async () => {
    const at = Date.UTC(2026, 10, 3)
    expect(await membership({ wallet: "0xabc" }, ctx(JSON.stringify({ firstLoginAt: at })))).toEqual({
      sinceMs: at,
      discountBps: null,
    })
  })

  it("has no membership before a first visit, or on the server", async () => {
    expect(await membership({ wallet: "0xabc" }, ctx(JSON.stringify({})))).toBeNull()
    expect(await membership({ wallet: "0xabc" }, ctx(null))).toBeNull()
    expect(await membership({ wallet: "0xabc" }, ctx(JSON.stringify({ firstLoginAt: 1 }), false))).toBeNull()
  })
})
