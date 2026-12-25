import { describe, expect, it, vi } from "vitest"
import type { TransactionIntent, TransactionPreview } from "@/app/lib/borrow-system/contracts"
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

  it("creates live intents and delegates production preview and execution", async () => {
    const previewTransaction = vi.fn(async (intent: TransactionIntent) => ({ intent }) as TransactionPreview)
    const executeTransaction = vi.fn(async () => null as never)
    const adapter = new ProductionTransactionAdapter({
      previewTransaction,
      executeTransaction,
      now: () => 123,
      generateId: () => "intent-live",
    })
    const intent = adapter.createIntent({
      type: "borrow",
      walletId: "wallet-1",
      marketId: "market-1",
      assetId: "asset-1",
      amountUsd6: 500_000_000n,
    })

    expect(intent).toMatchObject({ id: "intent-live", requestedAt: 123, simulated: false, actionType: "borrow" })
    expect(intent.payload).toMatchObject({ type: "borrow", assetId: "asset-1" })
    await adapter.previewTransaction(intent)
    await adapter.executeTransaction(intent)
    expect(previewTransaction).toHaveBeenCalledWith(intent)
    expect(executeTransaction).toHaveBeenCalledWith(intent)
  })
})
