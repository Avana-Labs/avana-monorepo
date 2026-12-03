import { describe, expect, it } from "vitest"
import {
  activityReceiptLink,
  chainExplorerBase,
  explorerButtonLabel,
  explorerTxUrl,
  isSimulatedTxHash,
  transactionReceiptPath,
} from "@/app/lib/activity/receipt-links"

const MINED = `0x${"A".repeat(64)}`

describe("activity receipt links", () => {
  it("tells simulated hashes from mined ones", () => {
    expect(isSimulatedTxHash("sim-abc123")).toBe(true)
    expect(isSimulatedTxHash("0xsim9f8e7d")).toBe(true)
    expect(isSimulatedTxHash(MINED)).toBe(false)
  })

  it("opens every Sandbox row in the in-app receipt", () => {
    expect(activityReceiptLink("sim-key/456", { sandbox: true, explorerBase: null })).toEqual({
      href: "/transactions/sim-key%2F456",
      external: false,
    })
    expect(activityReceiptLink(MINED, { sandbox: true, explorerBase: "https://sepolia.etherscan.io" })).toEqual({
      href: transactionReceiptPath(MINED),
      external: false,
    })
  })

  it("opens a mined hash in the in-app receipt in a chain mode, with or without an explorer", () => {
    const inApp = { href: `/transactions/${MINED.toLowerCase()}`, external: false }
    expect(activityReceiptLink(MINED, { sandbox: false, explorerBase: "https://sepolia.etherscan.io" })).toEqual(inApp)
    // Anvil has no explorer; its receipt page still reads the chain.
    expect(activityReceiptLink(MINED, { sandbox: false, explorerBase: null })).toEqual(inApp)
  })

  it("has no receipt without a hash, or for a simulated hash in a chain mode", () => {
    expect(activityReceiptLink("", { sandbox: true, explorerBase: null })).toBeNull()
    expect(activityReceiptLink("sim-abc", { sandbox: false, explorerBase: "https://sepolia.etherscan.io" })).toBeNull()
  })

  it("builds the explorer's transaction URL and names Etherscan on its button", () => {
    expect(explorerTxUrl("https://sepolia.etherscan.io/", MINED)).toBe(`https://sepolia.etherscan.io/tx/${MINED.toLowerCase()}`)
    expect(explorerButtonLabel("https://sepolia.etherscan.io")).toBe("View on Etherscan")
    expect(explorerButtonLabel("https://etherscan.io")).toBe("View on Etherscan")
    expect(explorerButtonLabel("https://sepolia.basescan.org")).toBe("View on explorer")
  })

  it("finds the network's explorer before services/convex answers and when a deployment names none", () => {
    expect(chainExplorerBase(11155111, undefined)).toBe("https://sepolia.etherscan.io")
    expect(chainExplorerBase(11155111, [{ chainId: 11155111, explorerUrl: null }])).toBe("https://sepolia.etherscan.io")
    expect(chainExplorerBase(8453, [])).toBe("https://basescan.org")
    // A deployment's own https explorer wins.
    expect(chainExplorerBase(11155111, [{ chainId: 11155111, explorerUrl: "https://explorer.example" }])).toBe(
      "https://explorer.example",
    )
  })

  it("has no explorer in Sandbox or on a local chain", () => {
    expect(chainExplorerBase(null, [{ chainId: 11155111, explorerUrl: "https://sepolia.etherscan.io" }])).toBeNull()
    expect(chainExplorerBase(31337, undefined)).toBeNull()
    expect(chainExplorerBase(31337, [{ chainId: 31337, explorerUrl: "http://localhost:5100" }])).toBeNull()
  })
})
