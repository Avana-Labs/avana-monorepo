import { describe, expect, it } from "vitest"
import { intentLabel, mergeInFlightIntents, type WalletIntent } from "../intent-rows"

const H1 = `0x${"1".repeat(64)}`
const H2 = `0x${"2".repeat(64)}`
const H3 = `0x${"3".repeat(64)}`

function intent(txHash: string, kind: string, status: string): WalletIntent {
  return {
    chainId: 11155111,
    txHash,
    kind,
    status,
    submittedAt: Date.UTC(2026, 11, 2, 12),
    href: `https://sepolia.etherscan.io/tx/${txHash}`,
  }
}

describe("in-flight intents in Activity (QA F-050)", () => {
  it("gives a transaction no row shows yet its own row, Pending while sent and plain once mined", () => {
    const { intentRows, pendingHashes } = mergeInFlightIntents(
      [intent(H1, "supply", "pending"), intent(H2, "approve", "included")],
      [],
    )
    expect(intentRows.map(({ txHash, status, label, kind }) => ({ txHash, status, label, kind }))).toEqual([
      { txHash: H1, status: "pending", label: "Supply", kind: "supply" },
      { txHash: H2, status: "included", label: "Approve", kind: "approve" },
    ])
    expect([...pendingHashes]).toEqual([H1])
    expect(intentRows[0]!.href).toBe(`https://sepolia.etherscan.io/tx/${H1}`)
    expect(intentRows[0]!.at).toBe("2026-12-02T12:00:00.000Z")
  })

  it("adds nothing for a transaction a session or indexed row already shows, by hash and action", () => {
    const rows = [
      { txHash: H1, kind: "supply" },
      // The indexer names a collateral withdrawal "reduce"; the intent's kind is the fee action.
      { txHash: H2.toUpperCase().replace("0X", "0x"), kind: "reduce" },
    ]
    const { intentRows, pendingHashes } = mergeInFlightIntents(
      [intent(H1, "supply", "pending"), intent(H2, "withdrawCollateral", "included")],
      rows,
    )
    expect(intentRows).toEqual([])
    // The session row of the sent, not mined, transaction shows Pending.
    expect(pendingHashes.has(H1)).toBe(true)
  })

  it("never shows one transaction twice, even when the row names its action another way", () => {
    const { intentRows } = mergeInFlightIntents([intent(H1, "claimFees", "included")], [{ txHash: H1, kind: "pledge" }])
    expect(intentRows).toEqual([])
  })

  it("adds nothing for final statuses", () => {
    const { intentRows, pendingHashes } = mergeInFlightIntents(
      ["indexed", "confirmed", "failed", "dropped"].map((status, i) =>
        intent(`0x${String(i + 4).repeat(64)}`, "borrow", status),
      ),
      [],
    )
    expect(intentRows).toEqual([])
    expect(pendingHashes.size).toBe(0)
  })

  it("keeps a row for an approval next to its action's row", () => {
    const { intentRows } = mergeInFlightIntents(
      [intent(H3, "approve", "pending"), intent(H1, "swap", "pending")],
      [{ txHash: H1, kind: "swap" }],
    )
    expect(intentRows.map((row) => row.txHash)).toEqual([H3])
  })

  it("names each fee action as Activity does", () => {
    expect(intentLabel("withdrawCollateral")).toBe("Withdraw")
    // A6: every fee claim reads "Collect fees".
    expect(intentLabel("claimFees")).toBe("Collect fees")
    expect(intentLabel("deleverage")).toBe("Deleverage")
    expect(intentLabel("rebalance")).toBe("Rebalance")
  })
})
