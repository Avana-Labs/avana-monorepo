import { cleanup, render, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const receipt = vi.hoisted(() => ({ release: undefined as undefined | (() => void) }))

// The final receipt answers only once the test lets it, after the next action has started.
vi.mock("@/app/lib/chain/public-client", () => ({
  chainPublicClient: () => ({
    getTransactionReceipt: () =>
      new Promise((resolve) => {
        receipt.release = () => resolve({ blockNumber: 9n, gasUsed: 1n, effectiveGasPrice: 1n })
      }),
    getBlock: async () => ({ timestamp: 1n, baseFeePerGas: 1n }),
  }),
}))

vi.mock("@/app/lib/action-system/action-transactions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/action-system/action-transactions")>()
  return { ...actual, actionPaidEth: vi.fn(async () => 0) }
})

import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"
import { actionPaidEth } from "@/app/lib/action-system/action-transactions"
import { reportChainProgress, resetChainProgress } from "@/app/lib/routers/wallet-steps"

const APPROVE = `0x${"aa".repeat(32)}`
const ACTION = `0x${"bb".repeat(32)}`

afterEach(() => {
  cleanup()
  resetChainProgress()
})

describe("the receipt's network fee", () => {
  it("counts the hashes of its own action, even once the next action has cleared the shared list", async () => {
    reportChainProgress({ hash: APPROVE, chainId: 11155111 })
    reportChainProgress({ hash: ACTION, chainId: 11155111 })
    render(
      <ActionSuccessStage
        success={{
          title: "Deposit successful",
          description: "",
          receiptHash: ACTION,
          receiptChainId: 11155111,
          metrics: [],
          primaryCtaLabel: "Done",
          primaryCtaHref: "/earn",
        }}
      />,
    )
    await waitFor(() => expect(receipt.release).toBeDefined())
    // The next action starts before this receipt is read.
    resetChainProgress()
    receipt.release!()
    await waitFor(() => expect(actionPaidEth).toHaveBeenCalled())
    expect(vi.mocked(actionPaidEth).mock.calls[0]![3]).toEqual([APPROVE, ACTION])
  })
})
