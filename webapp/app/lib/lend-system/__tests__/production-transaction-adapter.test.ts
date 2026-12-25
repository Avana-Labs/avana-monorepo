import { describe, expect, it } from "vitest"
import { ProductionLendTransactionAdapter } from "@/app/lib/lend-system/production-transaction-adapter"

describe("ProductionLendTransactionAdapter", () => {
  it("blocks previews and refuses execution until transaction handlers are provided", async () => {
    const adapter = new ProductionLendTransactionAdapter({ now: () => 123, generateId: () => "intent-live" })
    const intent = adapter.createIntent({
      type: "deposit",
      walletId: "wallet-1",
      marketId: "eth",
      depositAmount: 1,
      walletBalance: 3,
    })

    const preview = await adapter.previewTransaction(intent)
    expect(preview.allowed).toBe(false)
    expect(preview.validationErrors).toEqual(["Transactions are not available yet."])
    await expect(adapter.executeTransaction(intent)).rejects.toThrow("Transactions are not available yet.")
  })
})
