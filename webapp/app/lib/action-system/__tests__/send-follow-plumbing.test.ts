import { describe, expect, it, vi } from "vitest"
import { ProductionTransactionAdapter } from "@/app/lib/borrow-system/production-transaction-adapter"
import { ProductionLendTransactionAdapter } from "@/app/lib/lend-system/production-transaction-adapter"

// The page's follower reaches the session's wallet factory through each adapter.
describe("an action's follower on its way to the wallet", () => {
  const follow = { follower: { id: 7 } }

  it("goes through the Borrow adapter", async () => {
    const executeTransaction = vi.fn(async () => ({}) as never)
    await new ProductionTransactionAdapter({ executeTransaction }).executeTransaction({} as never, follow)
    expect(executeTransaction).toHaveBeenCalledWith({}, follow)
  })

  it("goes through the Lend adapter", async () => {
    const executeTransaction = vi.fn(async () => ({}) as never)
    await new ProductionLendTransactionAdapter({ executeTransaction }).executeTransaction({} as never, follow)
    expect(executeTransaction).toHaveBeenCalledWith({}, follow)
  })
})
