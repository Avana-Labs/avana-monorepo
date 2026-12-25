import { describe, expect, it } from "vitest"
import type { TransactionIntent } from "@/app/lib/borrow-system/contracts"
import { ProductionTransactionAdapter } from "@/app/lib/borrow-system/production-transaction-adapter"
import { parseFixed } from "@/app/lib/borrow-system/model"

describe("transaction adapter contracts", () => {
  it("blocks previews and refuses execution until transaction handlers are provided", async () => {
    const adapter = new ProductionTransactionAdapter()
    const intent: TransactionIntent = {
      id: "intent-1",
      actionType: "borrow",
      walletId: "wallet-1",
      marketId: "market-1",
      assetId: "asset-1",
      amountUsd6: parseFixed("500", 6),
      requestedAt: Date.now(),
      simulated: false,
    }

    const preview = await adapter.previewTransaction(intent)
    expect(preview.allowed).toBe(false)
    expect(preview.validationErrors).toEqual(["Transactions are not available yet."])
    await expect(adapter.executeTransaction(intent)).rejects.toThrow("Transactions are not available yet.")
  })
})
