import { describe, expect, it, vi } from "vitest"
import type { RouterChain, RouterWallet } from "../pull"
import { sendRouterCall } from "../send"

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

  it("waits for the wallet's pending transactions, then simulates, then asks the wallet (check 112)", async () => {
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

  it("leaves the gas to the wallet when the node cannot estimate", async () => {
    const { chain, wallet, sendTransaction } = fixtures(null)
    await sendRouterCall({ chain, wallet, call: { to: TO, data: "0x1234" } })
    expect(sendTransaction).toHaveBeenCalledWith({ to: TO, data: "0x1234" })
  })
})
