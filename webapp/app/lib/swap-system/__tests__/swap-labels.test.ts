import { describe, expect, it } from "vitest"
import { quoteStateOf, SWAP_RESTRICTION_STATUS, swapButtonState } from "@/app/lib/swap-system/swap-labels"

const ready = {
  swapsAvailable: true,
  hasInput: true,
  hasOutput: true,
  onSelectToken: () => undefined,
  hasBalance: true,
  amountMissing: false,
  restriction: null,
  quoteState: "valid" as const,
  quoteReady: true,
  priceImpactPct: 0.1,
  actionLabel: "Swap 1 ETH",
  onReview: () => undefined,
  onRetry: () => undefined,
}
const look = (o: Partial<Parameters<typeof swapButtonState>[0]>) => {
  const state = swapButtonState({ ...ready, ...o })
  return [state.kind, "label" in state ? state.label : "reason" in state ? state.reason : undefined]
}

// Owner's button design (8 Dec 2026): one button for the Swap page and every Swap tab; it carries every message.
describe("the swap card's main button", () => {
  it("reads one state at a time, in order", () => {
    expect(look({ swapsAvailable: false, hasInput: false })).toEqual(["blocked", "No swaps here"])
    expect(look({ hasOutput: false, hasBalance: false })).toEqual(["blocked", "Select a token"])
    expect(look({ hasBalance: false })).toEqual(["blocked", "Insufficient {symbol}"])
    expect(look({ amountMissing: true })).toEqual(["input", undefined])
    expect(look({ restriction: "Minimum 0.001 ETH" })).toEqual(["blocked", "Minimum 0.001 ETH"])
    // A loading quote keeps the action on the button (no "Getting quote…" flash).
    expect(look({ quoteState: "loading", quoteReady: false })).toEqual(["ready", "Swap 1 ETH"])
    expect(look({ quoteState: "unsupported", quoteReady: false })).toEqual(["blocked", "Pair unavailable"])
    expect(look({ quoteState: "error", quoteReady: false })[0]).toBe("retry")
    expect(look({ priceImpactPct: 6 })).toEqual(["warning", "Swap 1 ETH"])
    expect(look({})).toEqual(["ready", "Swap 1 ETH"])
  })

  it("greys the main button while a token is missing; the token pill opens the picker (Uniswap)", () => {
    const state = swapButtonState({ ...ready, hasOutput: false })
    expect(state).toEqual({ kind: "blocked", reason: "Select a token" })
  })

  it("offers Try again only after a transient quote failure, never for an unsupported pair", () => {
    expect(quoteStateOf("valid")).toBe("valid")
    expect(quoteStateOf("unsupported")).toBe("unsupported")
    expect(quoteStateOf("expired")).toBe("error")
    expect(quoteStateOf("error")).toBe("error")
    expect(look({ quoteState: quoteStateOf("unsupported"), quoteReady: false })[0]).not.toBe("retry")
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
    expect(SWAP_RESTRICTION_STATUS.unsupported_pair).toBe("Pair unavailable")
    expect(SWAP_RESTRICTION_STATUS.ineligible_deposited).toBe("Deposited in Lend")
    expect(SWAP_RESTRICTION_STATUS.ineligible_pledged).toBe("Pledged as collateral")
    expect(SWAP_RESTRICTION_STATUS.ineligible_protocol_locked).toBe("Locked by protocol")
    expect(SWAP_RESTRICTION_STATUS.ineligible_lp_token).toBe("Not swappable")
    expect(SWAP_RESTRICTION_STATUS.unsupported_asset).toBe("Not swappable")
  })
})
