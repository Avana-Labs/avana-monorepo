import { describe, expect, it, vi } from "vitest"
import type { RouterChain, RouterWallet } from "../pull"
import { toEventSelector, type Log } from "viem"
import { innerOutcome, sendRouterCall } from "../send"

const ACCOUNT = "0x00000000000000000000000000000000000000a1" as const
const TO = "0x00000000000000000000000000000000000000b2" as const

function fixtures(estimate: bigint | null) {
  const sendTransaction = vi.fn(async () => "0xabc" as const)
  const chain = {
    readContract: vi.fn(),
    latestBlockTimestamp: vi.fn(),
    call: vi.fn(async () => ({ ok: true as const, data: "0x" as const })),
    estimateGas: vi.fn(async () => estimate),
    waitForReceipt: vi.fn(async () => ({ status: "success" as const, logs: [] })),
  } as unknown as RouterChain
  const wallet = { account: ACCOUNT, chainId: 31337, sendTransaction, signTypedData: vi.fn() } as unknown as RouterWallet
  return { chain, wallet, sendTransaction }
}

describe("sendRouterCall", () => {
  it("sends with a quarter more gas than the estimate, so a small state change before the block cannot run it dry", async () => {
    const { chain, wallet, sendTransaction } = fixtures(200_000n)
    await sendRouterCall({ chain, wallet, call: { to: TO, data: "0x1234" } })
    expect(sendTransaction).toHaveBeenCalledWith({ to: TO, data: "0x1234", gas: 250_000n })
  })

  it("waits for the wallet's pending transactions, then simulates, then asks the wallet", async () => {
    const { chain, wallet, sendTransaction } = fixtures(null)
    const order: string[] = []
    let settle!: () => void
    chain.settlePending = vi.fn(() => new Promise<void>((resolve) => (settle = () => (order.push("settled"), resolve()))))
    vi.mocked(chain.call).mockImplementation(async () => (order.push("simulated"), { ok: true as const, data: "0x" as const }))
    sendTransaction.mockImplementation(async () => (order.push("sent"), "0xabc" as const))

    const sending = sendRouterCall({ chain, wallet, call: { to: TO, data: "0x1234" } })
    await Promise.resolve()
    expect(order).toEqual([])
    settle()
    await sending
    expect(chain.settlePending).toHaveBeenCalledWith(ACCOUNT)
    expect(order).toEqual(["settled", "simulated", "sent"])
  })

  it("sends nothing when the call reverts on the state the pending transaction left", async () => {
    const { chain, wallet, sendTransaction } = fixtures(null)
    chain.settlePending = vi.fn(async () => undefined)
    vi.mocked(chain.call).mockResolvedValue({ ok: false, error: Object.assign(new Error("reverted"), { data: `0x8b063d73${"0".repeat(128)}` }) })
    await expect(sendRouterCall({ chain, wallet, call: { to: TO, data: "0x1234" } })).rejects.toThrow("The price moved too far for this size.")
    expect(sendTransaction).not.toHaveBeenCalled()
  })

  it("records the sped-up hash for Activity and returns it as the send's", async () => {
    const { chain, wallet } = fixtures(null)
    const faster = `0x${"fa".repeat(32)}` as const
    vi.mocked(chain.waitForReceipt).mockResolvedValue({ status: "success", logs: [], hash: faster })
    const onSubmitted = vi.fn()
    const sent = await sendRouterCall({ chain, wallet, call: { to: TO, data: "0x1234" }, onSubmitted })
    expect(onSubmitted.mock.calls).toEqual([["0xabc"], [faster]])
    expect(sent.hash).toBe(faster)
  })

  it("reads a batch the wallet reports failed with no transaction as failed, never as an unreturned one", async () => {
    const { chain, wallet } = fixtures(null)
    const batched = {
      ...wallet,
      batch: {
        mode: "atomic" as const,
        queued: [{ to: TO, data: "0x01" as const }],
        after: [],
        sendCalls: vi.fn(async () => "batch-1"),
        waitForCalls: vi.fn(async () => ({ status: "reverted" as const, hashes: [] })),
      },
    } as unknown as RouterWallet
    await expect(sendRouterCall({ chain, wallet: batched, call: { to: TO, data: "0x1234" } })).rejects.toThrow("The transaction failed.")
  })

  it("leaves the gas to the wallet when the node cannot estimate", async () => {
    const { chain, wallet, sendTransaction } = fixtures(null)
    await sendRouterCall({ chain, wallet, call: { to: TO, data: "0x1234" } })
    expect(sendTransaction).toHaveBeenCalledWith({ to: TO, data: "0x1234" })
  })

  describe("a smart wallet's bundle that landed", () => {
    const ENTRY_POINT = "0x0000000071727de22e5e9d8baf0edac6f37da032" as const
    const TOKEN = "0x00000000000000000000000000000000000000c3" as const
    const word = (value: bigint | string) => (typeof value === "bigint" ? value.toString(16) : value.slice(2)).padStart(64, "0")
    const operation = (success: boolean, sender: string = ACCOUNT): Log =>
      ({
        address: ENTRY_POINT,
        topics: [toEventSelector("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)"), `0x${"11".repeat(32)}`, `0x${word(sender)}`, `0x${word(0n)}`],
        data: `0x${word(1n)}${word(success ? 1n : 0n)}${word(10n)}${word(20n)}`,
      }) as unknown as Log
    const transfer = { address: TOKEN, topics: [toEventSelector("Transfer(address,address,uint256)")], data: "0x" } as unknown as Log
    const batched = (wallet: RouterWallet) =>
      ({
        ...wallet,
        batch: {
          mode: "atomic" as const,
          queued: [{ to: TO, data: "0x01" as const }],
          after: [],
          sendCalls: vi.fn(async () => "batch-1"),
          waitForCalls: vi.fn(async () => ({ status: "success" as const, hashes: [`0x${"ab".repeat(32)}` as const] })),
        },
      }) as unknown as RouterWallet

    it("an inner call that reverted is a revert, though the bundle succeeded", async () => {
      const { chain, wallet } = fixtures(null)
      vi.mocked(chain.waitForReceipt).mockResolvedValue({ status: "success", logs: [operation(false)] })
      expect((await sendRouterCall({ chain, wallet: batched(wallet), call: { to: TO, data: "0x1234" } })).status).toBe("reverted")
    })

    it("a bundle that moved nothing is never shown as done: Activity has the result", async () => {
      const { chain, wallet } = fixtures(null)
      vi.mocked(chain.waitForReceipt).mockResolvedValue({ status: "success", logs: [operation(true)] })
      await expect(sendRouterCall({ chain, wallet: batched(wallet), call: { to: TO, data: "0x1234" } })).rejects.toThrow("Check Activity")
    })

    it("a bundle that moved tokens is a success", async () => {
      const { chain, wallet } = fixtures(null)
      vi.mocked(chain.waitForReceipt).mockResolvedValue({ status: "success", logs: [operation(true), transfer] })
      expect((await sendRouterCall({ chain, wallet: batched(wallet), call: { to: TO, data: "0x1234" } })).status).toBe("success")
    })

    it("an account or EIP-7702 batch keeps the receipt's own status, logs or none", async () => {
      expect(innerOutcome([], ACCOUNT)).toBe("success")
      expect(innerOutcome([transfer], ACCOUNT)).toBe("success")
      // Another wallet's failed operation in the same bundle is not this one's.
      expect(innerOutcome([operation(false, "0x00000000000000000000000000000000000000d4"), transfer], ACCOUNT)).toBe("success")
      const { chain, wallet } = fixtures(null)
      expect((await sendRouterCall({ chain, wallet: batched(wallet), call: { to: TO, data: "0x1234" } })).status).toBe("success")
      expect((await sendRouterCall({ chain, wallet, call: { to: TO, data: "0x1234" } })).status).toBe("success")
    })

    it("a Safe's ExecutionFailure is a revert", () => {
      const failure = { address: ACCOUNT, topics: [toEventSelector("ExecutionFailure(bytes32,uint256)")], data: "0x" } as unknown as Log
      expect(innerOutcome([failure], ACCOUNT)).toBe("reverted")
    })
  })
})
