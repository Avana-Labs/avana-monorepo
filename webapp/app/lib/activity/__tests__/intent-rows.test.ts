import { describe, expect, it } from "vitest"
import { intentAsActivityRow, intentLabel, mergeInFlightIntents, withIntentTokens, type IntentActivityRow, type WalletIntent } from "../intent-rows"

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
      { txHash: H1, status: "pending", label: "Deposit", kind: "supply" },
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

  it("adds nothing for the final statuses an indexed row already says", () => {
    const { intentRows, pendingHashes } = mergeInFlightIntents(
      ["indexed", "confirmed", "dropped"].map((status, i) => intent(`0x${String(i + 4).repeat(64)}`, "borrow", status)),
      [],
    )
    expect(intentRows).toEqual([])
    expect(pendingHashes.size).toBe(0)
  })

  it("keeps a reverted transaction as a Failed row with its hash, a reverted approval aside", () => {
    const { intentRows, pendingHashes } = mergeInFlightIntents(
      [intent(H1, "swap", "failed"), intent(H2, "approve", "failed")],
      [],
    )
    expect(intentRows.map(({ txHash, status, label }) => ({ txHash, status, label }))).toEqual([
      { txHash: H1, status: "failed", label: "Swap" },
    ])
    expect(pendingHashes.size).toBe(0)
    // The session's own failed row for the same hash stays the only one.
    expect(mergeInFlightIntents([intent(H1, "swap", "failed")], [{ txHash: H1, kind: "swap" }]).intentRows).toEqual([])
  })

  it("keeps a Swap page swap once confirmed: swaps are not indexed", () => {
    const { intentRows } = mergeInFlightIntents([intent(H1, "swap", "confirmed"), intent(H2, "borrow", "confirmed")], [])
    expect(intentRows.map(({ txHash, status, label }) => ({ txHash, status, label }))).toEqual([
      { txHash: H1, status: "confirmed", label: "Swap" },
    ])
  })

  it("keeps a row for an approval next to its action's row", () => {
    const { intentRows } = mergeInFlightIntents(
      [intent(H3, "approve", "pending"), intent(H1, "swap", "pending")],
      [{ txHash: H1, kind: "swap" }],
    )
    expect(intentRows.map((row) => row.txHash)).toEqual([H3])
  })

  it("names each fee action as Activity does", () => {
    expect(intentLabel("withdrawCollateral")).toBe("Remove")
    expect(intentLabel("addCollateral")).toBe("Increase")
    expect(intentLabel("claimRewards")).toBe("Claim")
    // A6: every fee claim reads "Collect fees".
    expect(intentLabel("claimFees")).toBe("Collect fees")
    expect(intentLabel("deleverage")).toBe("Deleverage")
    expect(intentLabel("rebalance")).toBe("Rebalance")
  })
})

describe("in-flight rows as Activity rows (S7-76)", () => {
  it("carry the product and kind their tab reads, for every intent kind the app records", () => {
    const kinds = ["supply", "withdraw", "pledge", "addCollateral", "withdrawCollateral", "borrow", "repay", "repayWithCollateral", "closeAccount", "claimFees", "deleverage", "loop", "close", "swap", "stake", "unstake", "cooldown", "claimRewards"]
    const intents = kinds.map((kind, i) => intent(`0x${String(i).padStart(64, "0")}`, kind, "pending"))
    const rows = mergeInFlightIntents(intents, []).intentRows.map(intentAsActivityRow)
    expect(Object.fromEntries(kinds.map((kind, i) => [kind, `${rows[i]!.product}/${rows[i]!.kind}`]))).toEqual({
      supply: "lend/supply",
      withdraw: "lend/withdraw",
      pledge: "borrow/pledge",
      addCollateral: "borrow/addCollateral",
      withdrawCollateral: "borrow/withdraw",
      borrow: "borrow/borrow",
      repay: "borrow/repay",
      repayWithCollateral: "borrow/repay",
      closeAccount: "borrow/closeAccount",
      claimFees: "borrow/claim",
      deleverage: "pool/deleverage",
      loop: "pool/loop",
      close: "pool/close",
      swap: "swap/swap",
      stake: "lend/stake",
      unstake: "lend/unstake",
      cooldown: "lend/startCooldown",
      claimRewards: "lend/claim",
    })
  })
})

describe("withIntentTokens", () => {
  const at = (minutes: number) => new Date(Date.UTC(2026, 11, 2, 12, minutes)).toISOString()
  const intentRow = (txHash: string, kind: string, minutes: number): IntentActivityRow => ({
    id: `intent:11155111:${txHash}`,
    chainId: 11155111,
    txHash,
    kind,
    label: intentLabel(kind),
    status: "included",
    at: at(minutes),
  })

  it("names a row's token from its receipt and an approval's from the action it was sent for", () => {
    const rows = withIntentTokens(
      [intentRow(H1, "approve", 0), intentRow(H2.toUpperCase().replace("0X", "0x"), "supply", 1)],
      { [H2]: { symbol: "GHO", amountLabel: "100 GHO" } },
      [],
    )
    expect(rows[1]!.token).toEqual({ symbol: "GHO", amountLabel: "100 GHO" })
    expect(rows[0]!.token).toEqual({ symbol: "GHO" })
  })

  it("takes an approval's token from an Activity row sent after it, never from one long after", () => {
    const [near] = withIntentTokens([intentRow(H1, "approve", 0)], {}, [{ at: at(2), token: { symbol: "USDC" } }])
    expect(near!.token).toEqual({ symbol: "USDC" })
    const [far] = withIntentTokens([intentRow(H1, "approve", 0)], {}, [{ at: at(30), token: { symbol: "USDC" } }])
    expect(far!.token).toBeUndefined()
  })

  it("leaves a non-approval with no receipt unnamed", () => {
    const [row] = withIntentTokens([intentRow(H3, "borrow", 0)], {}, [{ at: at(1), token: { symbol: "GHO" } }])
    expect(row!.token).toBeUndefined()
  })
})
