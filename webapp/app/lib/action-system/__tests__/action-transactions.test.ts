import { afterEach, describe, expect, it, vi } from "vitest"
import {
  actionHashesEndingWith,
  actionPaidEth,
  actionTransactionHashes,
} from "@/app/lib/action-system/action-transactions"
import { reportChainProgress, resetChainProgress } from "@/app/lib/routers/wallet-steps"

const APPROVE = `0x${"aa".repeat(32)}`
const ACTION = `0x${"bb".repeat(32)}`

afterEach(() => resetChainProgress())

describe("action transactions", () => {
  it("keeps every hash the action sent, in order, until the next action starts", () => {
    resetChainProgress()
    reportChainProgress({ hash: APPROVE, chainId: 11155111 })
    reportChainProgress({ block: 10n })
    reportChainProgress({ hash: ACTION, chainId: 11155111 })
    expect(actionTransactionHashes()).toEqual([APPROVE, ACTION])
    resetChainProgress()
    expect(actionTransactionHashes()).toEqual([])
  })

  it("counts the approvals only when the final hash is one of the action's", () => {
    expect(actionHashesEndingWith(ACTION, [APPROVE, ACTION])).toEqual([APPROVE, ACTION])
    expect(actionHashesEndingWith(ACTION, [APPROVE])).toEqual([ACTION])
  })

  it("sums gas used times the price paid over every transaction, approvals included", async () => {
    const receipts: Record<string, { gasUsed: bigint; effectiveGasPrice: bigint; blockNumber: bigint }> = {
      [APPROVE]: { gasUsed: 128_249n, effectiveGasPrice: 1_000_000_000n, blockNumber: 1n },
      [ACTION]: { gasUsed: 573_960n, effectiveGasPrice: 1_000_000_000n, blockNumber: 2n },
    }
    const client = {
      getTransactionReceipt: vi.fn(async ({ hash }: { hash: string }) => receipts[hash]!),
      getBlock: vi.fn(async () => ({ baseFeePerGas: 20_000_000n })),
    }
    const paid = await actionPaidEth(client as never, 11155111, ACTION, [APPROVE, ACTION])
    expect(paid).toBeCloseTo((128_249 + 573_960) / 1e9, 12)
  })

  it("is 0 when the final receipt cannot be read, so the receipt keeps the estimate", async () => {
    const client = {
      getTransactionReceipt: vi.fn(async () => {
        throw new Error("not found")
      }),
      getBlock: vi.fn(),
    }
    expect(await actionPaidEth(client as never, 11155111, ACTION, [ACTION])).toBe(0)
  })
})
