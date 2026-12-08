import { describe, expect, it } from "vitest"
import { quoteFailureStatus, quoteStateOf, SWAP_RESTRICTION_STATUS, swapPrimaryLabel } from "@/app/lib/swap-system/swap-labels"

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
    expect(swapPrimaryLabel({ ...ready, quoteState: "unsupported" })).toBe("Swap unavailable")
    expect(swapPrimaryLabel({ ...ready, quoteState: "error" })).toBe("Try again")
    expect(swapPrimaryLabel(ready)).toBe("Review")
  })

  it("offers Try again only after a transient quote failure, never for an unsupported pair", () => {
    expect(quoteStateOf("valid")).toBe("valid")
    expect(quoteStateOf("unsupported")).toBe("unsupported")
    expect(quoteStateOf("expired")).toBe("error")
    expect(quoteStateOf("error")).toBe("error")
    expect(swapPrimaryLabel({ ...ready, quoteState: quoteStateOf("unsupported") })).not.toBe("Try again")
  })
})

// Status lines are two words, three at most (3 Dec 2026).
describe("the status line for a failed quote", () => {
  it("names why the quote failed", () => {
    expect(quoteFailureStatus("unsupported")).toBe("Pair not supported")
    expect(quoteFailureStatus("expired")).toBe("Quote expired")
    expect(quoteFailureStatus("stale")).toBe("Quote expired")
    expect(quoteFailureStatus("error")).toBe("Quote failed")
    expect(quoteFailureStatus(null)).toBe("Quote failed")
  })
})

describe("the status line for an amount the swap rules reject", () => {
  it("says why in a few words, with the limit where there is one", () => {
    expect(SWAP_RESTRICTION_STATUS.invalid_amount).toBe("Invalid amount")
    expect(SWAP_RESTRICTION_STATUS.below_minimum).toBe("Minimum {amount}")
    expect(SWAP_RESTRICTION_STATUS.above_maximum).toBe("Maximum {amount}")
    expect(SWAP_RESTRICTION_STATUS.insufficient_native_gas).toBe("Keep {amount} ETH")
    expect(SWAP_RESTRICTION_STATUS.insufficient_balance).toBe("Insufficient {symbol}")
    expect(SWAP_RESTRICTION_STATUS.same_asset).toBe("Same token")
    expect(SWAP_RESTRICTION_STATUS.unsupported_pair).toBe("Pair not supported")
    expect(SWAP_RESTRICTION_STATUS.ineligible_deposited).toBe("Deposited in Lend")
    expect(SWAP_RESTRICTION_STATUS.ineligible_pledged).toBe("Pledged as collateral")
    expect(SWAP_RESTRICTION_STATUS.ineligible_protocol_locked).toBe("Locked by protocol")
    expect(SWAP_RESTRICTION_STATUS.ineligible_lp_token).toBe("Not swappable")
    expect(SWAP_RESTRICTION_STATUS.unsupported_asset).toBe("Not swappable")
  })
})
