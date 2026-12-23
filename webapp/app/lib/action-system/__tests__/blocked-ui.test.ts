import { describe, expect, it } from "vitest"
import { blockedCtaLabel } from "@/app/lib/action-system/blocked-ui"

describe("blockedCtaLabel", () => {
  it("explains Umbrella cooldown and reward gates without suggesting a smaller amount", () => {
    expect(blockedCtaLabel("Start a new cooldown when the current window has closed.").label).toBe("Wait for cooldown")
    expect(blockedCtaLabel("Complete cooldown before withdrawing.").label).toBe("Wait for cooldown")
    expect(blockedCtaLabel("Withdrawal window expired. Restart cooldown.").label).toBe("Restart cooldown")
    expect(blockedCtaLabel("This coverage scope is inactive.").label).toBe("Coverage inactive")
    expect(blockedCtaLabel("No rewards to claim").label).toBe("Nothing to claim")
    expect(blockedCtaLabel("Price unavailable during cooldown").label).toBe("Price unavailable")
  })

  it("uses a {symbol} placeholder on insufficient-balance blocks", () => {
    // The ticker is interpolated at render (after translation), so the label is a key.
    expect(blockedCtaLabel("Insufficient wallet balance.", { symbol: "USDC" })).toEqual({
      label: "Insufficient {symbol}",
    })
    expect(blockedCtaLabel("You don't have enough balance to repay this amount.", { symbol: "ETH" })).toEqual({
      label: "Insufficient {symbol}",
    })
    // A withdrawal over the deposit (Sepolia's lend preview) read "Not available" (22 Dec review).
    expect(blockedCtaLabel("The amount exceeds your available withdrawal.", { symbol: "USDC" })).toEqual({
      label: "Insufficient {symbol}",
    })
    // Without a symbol it falls back to a generic balance label.
    expect(blockedCtaLabel("Insufficient balance").label).toBe("Insufficient balance")
  })

  it("maps no-collateral to a disabled in-place label", () => {
    expect(blockedCtaLabel("You have no collateral in this market yet.")).toEqual({
      label: "No collateral",
    })
    expect(blockedCtaLabel("Deposit collateral before borrowing")).toEqual({
      label: "No collateral",
    })
  })

  it("maps a missing position to No position", () => {
    expect(blockedCtaLabel("No open position in this market.").label).toBe("No position")
  })

  it("maps liquidity, borrowing power, and market-state blocks to short labels", () => {
    expect(blockedCtaLabel("There isn't enough liquidity for this amount right now.").label).toBe(
      "Insufficient liquidity",
    )
    expect(blockedCtaLabel("You don't have enough borrowing power for this amount.").label).toBe("Reduce amount")
    expect(blockedCtaLabel("Maximum safe borrow is $8,141.41, limited by a health factor of 1.10.").label).toBe(
      "Reduce amount",
    )
    // An unknown block reads "Not available", never "Reduce amount".
    expect(blockedCtaLabel("Something unexpected happened.").label).toBe("Not available")
    expect(blockedCtaLabel("Borrowing unavailable").label).toBe("Borrowing unavailable")
    expect(blockedCtaLabel("Market is paused.").label).toBe("Market paused")
    expect(blockedCtaLabel("Deposit would exceed the market supply cap.").label).toBe("Supply cap reached")
    expect(blockedCtaLabel("You don't have enough LP in your wallet for this deposit.").label).toBe("Insufficient LP")
  })

  it("handles claim and empty-amount reasons", () => {
    expect(blockedCtaLabel("Nothing to claim").label).toBe("Nothing to claim")
    expect(blockedCtaLabel("Select rewards to claim").label).toBe("Select rewards")
    // Borrow LP fees: "Collect fees" with nothing to collect, or nothing selected.
    expect(blockedCtaLabel("No fees yet").label).toBe("No fees yet")
    expect(blockedCtaLabel("Select fees").label).toBe("Select fees")
    expect(blockedCtaLabel("Amount must be positive.").label).toBe("Enter an amount")
  })
})
