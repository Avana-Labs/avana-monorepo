import { describe, expect, it, vi } from "vitest"
import { MemoryDatabase } from "../runtime/db"
import { SandboxLendTransactionAdapter } from "@sandbox/app/lib/lend-system/sandbox-transaction-adapter"
import { buildMockLendSystemState } from "@sandbox/app/lib/lend-system/mock"
import type { LendSystemState } from "@sandbox/app/lib/lend-engine"
import { runActionSubmitFlow } from "@/app/lib/action-system/action-submit-runtime"

// X89: a reload while a Sandbox Earn deposit says "Processing…". Nothing may be half applied: the deposit either
// lands whole (its engine write committed and saved) or not at all (form reset, balance unchanged, no Activity row,
// which is then the truth).

const WALLET = "0x0000000000000000000000000000000000000a11"
const macrotask = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("a Sandbox action interrupted by a reload (X89)", () => {
  it("shows Processing before anything is written: a reload then leaves nothing behind", async () => {
    const order: string[] = []
    await runActionSubmitFlow({
      simulated: true,
      onStage: (stage) => order.push(stage),
      execute: async () => {
        order.push("execute")
        return { receipt: { status: "success" } }
      },
    })
    // The Sandbox's "Processing…" is pacing before the one engine write: the write runs after it.
    expect(order.indexOf("processing")).toBeLessThan(order.indexOf("execute"))
    expect(order.slice(order.indexOf("execute"))).toEqual(["execute", "confirmed", "refreshing_position", "reconciled"])
  })

  it("the tab's save never holds half a mutation: a save during it keeps none of its writes", async () => {
    const db = new MemoryDatabase({})
    const balance = db.insertRaw("productBalances", { wallet: WALLET, assetId: "usdc", amount: 10_000 })
    const writer = db.writer()
    let saved: ReturnType<MemoryDatabase["dumpTables"]> | null = null
    await db.transaction(async () => {
      await writer.patch(balance, { amount: 9_000 })
      await writer.insert("transactions", { wallet: WALLET, kind: "deposit", status: "success", amountUsd: 1_000 })
      // The "pagehide" save of a reload lands between two steps of the mutation.
      await macrotask()
      saved = db.dumpTables(["productBalances", "transactions", "positions"])
      await writer.insert("positions", { wallet: WALLET, product: "lend", marketSlug: "usdc" })
    })
    expect(saved!.tables.productBalances).toEqual([expect.objectContaining({ amount: 10_000 })])
    expect(saved!.tables.transactions).toEqual([])
    expect(saved!.tables.positions).toEqual([])
    // Once it commits, a save holds all of it.
    const after = db.dumpTables(["productBalances", "transactions", "positions"])
    expect(after.tables.productBalances).toEqual([expect.objectContaining({ amount: 9_000 })])
    expect(after.tables.transactions).toHaveLength(1)
    expect(after.tables.positions).toHaveLength(1)
  })

  it("a nested write still running is left out too, and a failed mutation leaves nothing", async () => {
    const db = new MemoryDatabase({})
    const writer = db.writer()
    let saved: ReturnType<MemoryDatabase["dumpTables"]> | null = null
    await db.transaction(async () => {
      await writer.insert("transactions", { wallet: WALLET, kind: "deposit" })
      await db.transaction(async () => {
        await writer.insert("positions", { wallet: WALLET })
        saved = db.dumpTables(["transactions", "positions"])
      })
    })
    expect(saved!.tables).toEqual({ transactions: [], positions: [] })
    await expect(
      db.transaction(async () => {
        await writer.insert("transactions", { wallet: WALLET, kind: "deposit" })
        throw new Error("rejected")
      }),
    ).rejects.toThrow("rejected")
    expect(db.dumpTables(["transactions"]).tables.transactions).toHaveLength(1)
  })

  it("the Earn session changes only once the engine has the deposit", async () => {
    const start: LendSystemState = { ...buildMockLendSystemState(WALLET), walletBalances: { [WALLET]: { usdc: 10_000 } } }
    const writeState = vi.fn()
    let settle: ((value: never) => void) | null = null
    const adapter = new SandboxLendTransactionAdapter({
      readState: () => start,
      writeState,
      // The engine's write never answers: the page reloads first.
      persistResult: () => new Promise((resolve) => (settle = resolve)),
    })
    const intent = adapter.createIntent({ type: "deposit", walletId: WALLET, marketId: "usdc", depositAmount: 1_000 })
    void adapter.executeTransaction(intent)
    await macrotask()
    expect(settle).not.toBeNull()
    expect(writeState).not.toHaveBeenCalled()

    // The engine refuses it: the session stays as it was and the page is told it failed.
    const refused = new SandboxLendTransactionAdapter({
      readState: () => start,
      writeState,
      persistResult: () => Promise.reject(new Error("engine refused")),
    })
    await expect(refused.executeTransaction(refused.createIntent({ type: "deposit", walletId: WALLET, marketId: "usdc", depositAmount: 1_000 }))).rejects.toThrow()
    expect(writeState).not.toHaveBeenCalled()
    expect(start.walletBalances[WALLET]!.usdc).toBe(10_000)
    expect(Object.keys(start.positions)).toEqual([])
  })
})
