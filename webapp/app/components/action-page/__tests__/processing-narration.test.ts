import { describe, expect, it } from "vitest"
import { processingNarrationScript } from "@/app/components/action-page/processing-narration"
import { getProcessingTitle } from "@/app/lib/action-system/action-page-labels"

describe("processingNarrationScript", () => {
  // Every descriptor verb (contracts.ts) maps to its own apt script, keyed by a line
  // unique to that script. Guards the "Supply"->pledge and "Deleverage"->deleverage
  // fixes so they never regress into the lend-deposit / loop narratives.
  const cases: Array<[string, string]> = [
    ["Borrow", "Opening your credit line"],
    ["Repay", "Freeing up your borrowing power"],
    ["Supply", "Pledging collateral on Aave v4"],
    ["Remove", "Unlocking your collateral"],
    ["Claim", "Signing your claim"],
    ["Deposit", "Minting your yield position"],
    ["Withdraw", "Withdrawing your deposit"],
    ["Swap", "Connecting to the swap router"],
    ["Redeem", "Tallying your rewards"],
  ]

  it.each(cases)("maps the %s verb to its own script", (verb, distinctiveLine) => {
    expect(processingNarrationScript(verb)).toContain(distinctiveLine)
  })

  it("names no venue a pool may not be on, and no market for a redemption", () => {
    for (const verb of ["Borrow", "Supply", "Pledge", "Redeem"]) {
      expect(processingNarrationScript(verb)).not.toContain("Connecting to Uniswap v3")
      expect(processingNarrationScript(verb)).not.toContain("Connecting to Aave v4")
    }
  })

  it("says deposit, never supply, in the Deposit and Withdraw scripts", () => {
    for (const verb of ["Deposit", "Withdraw"]) {
      for (const line of processingNarrationScript(verb)) expect(line).not.toMatch(/suppl/i)
    }
  })

  it("falls back to a generic script for an unrecognized verb", () => {
    expect(processingNarrationScript("Frobnicate")).toContain("Confirming on-chain")
  })

  it("gives every action a readable, multi-line script", () => {
    for (const [verb] of cases) {
      expect(processingNarrationScript(verb)).toHaveLength(5)
    }
  })

  it("uses the correct present participle for swap", () => {
    expect(getProcessingTitle("Swap", "ETH")).toBe("Swapping ETH")
  })
})
