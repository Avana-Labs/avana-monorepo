import { describe, expect, it } from "vitest"
import { swapPrimaryLabel } from "@/app/lib/swap-system/swap-labels"

const ready = {
  swapsAvailable: true,
  hasInput: true,
  hasOutput: true,
  hasBalance: true,
  amountValid: true,
  amountMissing: false,
  quoteState: "ready",
}

// Empty-states spec (Josue, 2 Dec 2026): one label function for the Swap page and every Swap tab, short labels.
describe("the swap card's main button", () => {
  it("reads one state at a time, in order", () => {
    expect(swapPrimaryLabel({ ...ready, swapsAvailable: false, hasInput: false })).toBe("Swap unavailable")
    expect(swapPrimaryLabel({ ...ready, hasOutput: false, hasBalance: false })).toBe("Select token")
    expect(swapPrimaryLabel({ ...ready, hasInput: false })).toBe("Select token")
    expect(swapPrimaryLabel({ ...ready, hasBalance: false })).toBe("Insufficient {symbol}")
    expect(swapPrimaryLabel({ ...ready, amountValid: false, amountMissing: true })).toBe("Enter an amount")
    expect(swapPrimaryLabel({ ...ready, amountValid: false })).toBe("Swap unavailable")
    expect(swapPrimaryLabel({ ...ready, quoteState: "loading" })).toBe("Getting quote…")
    expect(swapPrimaryLabel({ ...ready, quoteState: "error" })).toBe("Try again")
    expect(swapPrimaryLabel(ready)).toBe("Review")
  })
})
