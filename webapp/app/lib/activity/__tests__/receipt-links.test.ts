import { describe, expect, it } from "vitest"
import { activityReceiptLink, isSimulatedTxHash, sandboxReceiptPath } from "@/app/lib/activity/receipt-links"

const MINED = `0x${"A".repeat(64)}`

describe("activity receipt links", () => {
  it("tells simulated hashes from mined ones", () => {
    expect(isSimulatedTxHash("sim-abc123")).toBe(true)
    expect(isSimulatedTxHash("0xsim9f8e7d")).toBe(true)
    expect(isSimulatedTxHash(MINED)).toBe(false)
  })

  it("opens every Sandbox row in the in-app receipt", () => {
    expect(activityReceiptLink("sim-key/456", { sandbox: true, explorerBase: null })).toEqual({
      href: "/sandbox/transactions/sim-key%2F456",
      external: false,
    })
    expect(activityReceiptLink(MINED, { sandbox: true, explorerBase: "https://sepolia.etherscan.io" })).toEqual({
      href: sandboxReceiptPath(MINED),
      external: false,
    })
  })

  it("opens a mined hash on the active network's explorer", () => {
    expect(activityReceiptLink(MINED, { sandbox: false, explorerBase: "https://sepolia.basescan.org/" })).toEqual({
      href: `https://sepolia.basescan.org/tx/${MINED.toLowerCase()}`,
      external: true,
    })
  })

  it("has no receipt without a hash, for a simulated hash in a chain mode, or without an explorer (Anvil)", () => {
    expect(activityReceiptLink("", { sandbox: true, explorerBase: null })).toBeNull()
    expect(activityReceiptLink("sim-abc", { sandbox: false, explorerBase: "https://sepolia.etherscan.io" })).toBeNull()
    expect(activityReceiptLink(MINED, { sandbox: false, explorerBase: null })).toBeNull()
  })
})
