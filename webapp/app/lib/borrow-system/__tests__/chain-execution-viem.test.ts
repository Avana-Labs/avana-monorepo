import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const wallet = vi.hoisted(() => ({
  status: "connected",
  onChange: undefined as undefined | ((account: { status: string }) => void),
  reconnect: vi.fn(),
  getWalletClient: vi.fn(),
  unsubscribe: vi.fn(),
}))

vi.mock("wagmi/actions", () => ({
  getAccount: () => ({ status: wallet.status }),
  reconnect: wallet.reconnect,
  getWalletClient: wallet.getWalletClient,
  watchAccount: (_config: unknown, options: { onChange: (account: { status: string }) => void }) => {
    wallet.onChange = options.onChange
    return wallet.unsubscribe
  },
}))
vi.mock("@/app/lib/web3/web3-provider", () => ({ wagmiConfig: {} }))

import { BATCH_WAIT_MS, connectedBorrowWallet, pendingHashOf, viemRouterChain, viemRouterWallet } from "../chain-execution-viem"
import { STILL_PENDING, StillPendingError } from "@/app/lib/routers/send-messages"
import { reportChainProgress, resetChainProgress } from "@/app/lib/routers/wallet-steps"

const address = "0x0000000000000000000000000000000000000001"

beforeEach(() => {
  vi.clearAllMocks()
  wallet.status = "connected"
  wallet.onChange = undefined
  wallet.reconnect.mockResolvedValue([])
  wallet.getWalletClient.mockImplementation(async () => {
    if (wallet.status !== "connected") throw new Error("Connector not connected")
    return { account: { address } }
  })
})

afterEach(() => vi.useRealTimers())

describe("the wallet handoff after a page reload", () => {
  it("signs and sends on the chain it was asked for, one transaction per action", async () => {
    const sendTransaction = vi.fn(async () => "0xabc")
    const signTypedData = vi.fn(async () => "0xsig")
    wallet.getWalletClient.mockResolvedValueOnce({ account: { address }, chain: { id: 31337 }, sendTransaction, signTypedData })
    const signer = await connectedBorrowWallet(31337)
    expect(signer?.chainId).toBe(31337)
    await signer!.sendTransaction({ to: address, data: "0x12" })
    expect(sendTransaction).toHaveBeenCalledWith(expect.objectContaining({ to: address, data: "0x12" }))
    expect(sendTransaction.mock.calls[0]).not.toHaveProperty("0.value")
    await signer!.signTypedData({ domain: { name: "Permit2" }, types: {}, primaryType: "X", message: {} })
    expect(signTypedData).toHaveBeenCalledWith(expect.objectContaining({ primaryType: "X", account: { address } }))
  })

  it("keeps the chain check when an account is already connected", async () => {
    wallet.getWalletClient.mockRejectedValueOnce(new Error("Connector chain mismatch"))
    expect(await connectedBorrowWallet(31337)).toBeNull()
    expect(wallet.getWalletClient).toHaveBeenCalledWith({}, { chainId: 31337 })
    expect(wallet.reconnect).not.toHaveBeenCalled()
  })
})

// A batch (wallet_sendCalls) has no hash until it is mined; the pending view finds it in the next block instead.
describe("pendingHashOf", () => {
  const mine = "0x00000000000000000000000000000000000000AA"
  const block = (transactions: unknown[]) => ({ getBlock: vi.fn(async () => ({ transactions })) }) as never

  it("returns the account's own transaction from the pending block", async () => {
    const client = block([
      { from: "0x00000000000000000000000000000000000000bb", hash: "0x01" },
      { from: mine.toLowerCase(), hash: "0x02" },
    ])
    expect(await pendingHashOf(client, mine)).toBe("0x02")
    expect((client as { getBlock: ReturnType<typeof vi.fn> }).getBlock).toHaveBeenCalledWith({ blockTag: "pending", includeTransactions: true })
  })
})

// A send waits for the wallet's own pending transactions, so its simulation runs on the state they leave.
describe("viemRouterChain settlePending", () => {
  const account = "0x00000000000000000000000000000000000000AA" as const

  it("waits until the pending transaction is mined", async () => {
    vi.useFakeTimers()
    let mined = 30
    const getTransactionCount = vi.fn(async ({ blockTag }: { blockTag: string }) => (blockTag === "pending" ? 31 : mined))
    let done = false
    const settled = viemRouterChain({ getTransactionCount } as never).settlePending!(account).then(() => (done = true))
    await vi.advanceTimersByTimeAsync(2_000)
    expect(done).toBe(false)
    mined = 31
    await vi.advanceTimersByTimeAsync(2_000)
    await settled
    expect(done).toBe(true)
    vi.useRealTimers()
  })

  it("does not block a send on a node that cannot count pending transactions", async () => {
    const getTransactionCount = vi.fn(async () => Promise.reject(new Error("unsupported")))
    await expect(viemRouterChain({ getTransactionCount } as never).settlePending!(account)).resolves.toBeUndefined()
  })
})

describe("a sent batch", () => {
  it("keeps watching a batch still pending after a long wait instead of calling it failed", async () => {
    const timeout = Object.assign(new Error("Timed out while waiting for call bundle with id \"b\" to be confirmed."), {
      name: "WaitForCallsStatusTimeoutError",
    })
    const waitForCallsStatus = vi
      .fn()
      .mockRejectedValueOnce(timeout)
      .mockResolvedValueOnce({ status: "success", receipts: [{ transactionHash: `0x${"ab".repeat(32)}`, blockNumber: 9n }] })
    const client = { account: { address }, chain: { id: 11155111 }, waitForCallsStatus } as never
    const landed = await viemRouterWallet(client, 11155111, "atomic").batch!.waitForCalls!("b")
    expect(landed).toEqual({ status: "success", hashes: [`0x${"ab".repeat(32)}`] })
    expect(waitForCallsStatus).toHaveBeenCalledTimes(2)
  })

  it("says still pending, never failed, once the whole wait has passed", async () => {
    vi.useFakeTimers()
    try {
      const waitForCallsStatus = vi.fn(async ({ timeout }: { timeout: number }) => {
        vi.advanceTimersByTime(timeout)
        throw Object.assign(new Error("Timed out"), { name: "WaitForCallsStatusTimeoutError" })
      })
      const client = { account: { address }, chain: { id: 11155111 }, waitForCallsStatus } as never
      // The hash the pending view found goes with it, so Activity follows the batch.
      reportChainProgress({ hash: `0x${"cd".repeat(32)}`, chainId: 11155111 })
      const error = await viemRouterWallet(client, 11155111, "atomic").batch!.waitForCalls!("b").catch((e: unknown) => e)
      expect(error).toBeInstanceOf(StillPendingError)
      expect(error).toMatchObject({ message: STILL_PENDING, hash: `0x${"cd".repeat(32)}` })
      expect(waitForCallsStatus.mock.calls.reduce((sum, [args]) => sum + args.timeout, 0)).toBe(BATCH_WAIT_MS)
      resetChainProgress()
    } finally {
      vi.useRealTimers()
    }
  })

  it("still fails on any other error", async () => {
    const waitForCallsStatus = vi.fn().mockRejectedValueOnce(new Error("Unknown bundle id"))
    const client = { account: { address }, chain: { id: 11155111 }, waitForCallsStatus } as never
    await expect(viemRouterWallet(client, 11155111, "atomic").batch!.waitForCalls!("b")).rejects.toThrow("Unknown bundle id")
  })
})
