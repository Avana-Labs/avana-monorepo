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

  it("leaves the gas to the wallet when the node cannot estimate", async () => {
    const { chain, wallet, sendTransaction } = fixtures(null)
    await sendRouterCall({ chain, wallet, call: { to: TO, data: "0x1234" } })
    expect(sendTransaction).toHaveBeenCalledWith({ to: TO, data: "0x1234" })
  })
})
