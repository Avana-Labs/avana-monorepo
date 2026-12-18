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

import { connectedBorrowWallet, pendingHashOf, viemRouterChain } from "../chain-execution-viem"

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
  it("waits for an existing reconnection before looking up the transaction wallet", async () => {
    wallet.status = "reconnecting"
    const pending = connectedBorrowWallet(31337)
    await vi.waitFor(() => expect(wallet.onChange).toBeDefined())
    expect(wallet.getWalletClient).not.toHaveBeenCalled()
    wallet.status = "connected"
    wallet.onChange!({ status: "connected" })
    expect((await pending)?.account).toBe(address)
    expect(wallet.unsubscribe).toHaveBeenCalledOnce()
    expect(wallet.reconnect).not.toHaveBeenCalled()
  })

  it("restores an already authorized connector when the runtime has just mounted", async () => {
    wallet.status = "disconnected"
    wallet.reconnect.mockImplementationOnce(async () => { wallet.status = "connected"; return [] })
    expect((await connectedBorrowWallet(31337))?.account).toBe(address)
    expect(wallet.reconnect).toHaveBeenCalledOnce()
  })

  it("returns an absent wallet when authorization has been removed", async () => {
    wallet.status = "disconnected"
    expect(await connectedBorrowWallet(31337)).toBeNull()
    expect(wallet.reconnect).toHaveBeenCalledOnce()
  })

  it("releases the connection watcher if restoration stalls", async () => {
    vi.useFakeTimers()
    wallet.status = "reconnecting"
    const pending = connectedBorrowWallet(31337)
    await vi.waitFor(() => expect(wallet.onChange).toBeDefined())
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await pending).toBeNull()
    expect(wallet.unsubscribe).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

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

  it("is null when the block does not list it, the node refuses, or there is no client", async () => {
    expect(await pendingHashOf(block([{ from: "0x00000000000000000000000000000000000000bb", hash: "0x01" }]), mine)).toBeNull()
    expect(await pendingHashOf({ getBlock: vi.fn(async () => Promise.reject(new Error("no pending"))) } as never, mine)).toBeNull()
    expect(await pendingHashOf(null, mine)).toBeNull()
  })
})

// A send waits for the wallet's own pending transactions, so its simulation runs on the state they leave (check 112).
describe("viemRouterChain settlePending", () => {
  const account = "0x00000000000000000000000000000000000000AA" as const

  it("returns at once when nothing of the wallet's is pending", async () => {
    const getTransactionCount = vi.fn(async () => 30)
    await viemRouterChain({ getTransactionCount } as never).settlePending!(account)
    expect(getTransactionCount).toHaveBeenCalledTimes(2)
  })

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
