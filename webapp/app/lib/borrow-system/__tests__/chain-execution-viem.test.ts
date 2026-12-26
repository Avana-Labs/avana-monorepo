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
const publicClient = vi.hoisted(() => ({ current: null as unknown }))
vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => publicClient.current }))

import { TransactionNotFoundError } from "viem"
import { SEND_WAIT_MS, connectedBorrowWallet, pendingHashOf, sendFate, viemRouterChain, viemRouterWallet } from "../chain-execution-viem"
import { followSend, heldSend } from "@/app/lib/routers/held-send"
import { SEND_CANCELLED, SEND_NOT_FOUND, STILL_PENDING, STILL_PENDING_UNTRACKED, StillPendingError } from "@/app/lib/routers/send-messages"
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
      expect(waitForCallsStatus.mock.calls.reduce((sum, [args]) => sum + args.timeout, 0)).toBe(SEND_WAIT_MS)
      resetChainProgress()
    } finally {
      vi.useRealTimers()
    }
  })

  it("still fails when the wallet no longer knows the batch", async () => {
    const waitForCallsStatus = vi.fn().mockRejectedValueOnce(Object.assign(new Error("Unknown bundle id"), { code: 5730 }))
    const client = { account: { address }, chain: { id: 11155111 }, waitForCallsStatus } as never
    await expect(viemRouterWallet(client, 11155111, "atomic").batch!.waitForCalls!("b")).rejects.toThrow("Unknown bundle id")
  })

  it("asks again after a read that failed (a locked wallet, a dropped connection), never calling it failed", async () => {
    vi.useFakeTimers()
    try {
      const waitForCallsStatus = vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error("The requested method and/or account has not been authorized"), { code: 4100 }))
        .mockResolvedValueOnce({ status: "success", receipts: [{ transactionHash: `0x${"ab".repeat(32)}`, blockNumber: 9n }] })
      const client = { account: { address }, chain: { id: 11155111 }, waitForCallsStatus } as never
      const landed = viemRouterWallet(client, 11155111, "atomic").batch!.waitForCalls!("b")
      await vi.advanceTimersByTimeAsync(5_000)
      await expect(landed).resolves.toEqual({ status: "success", hashes: [`0x${"ab".repeat(32)}`] })
    } finally {
      resetChainProgress()
      vi.useRealTimers()
    }
  })

  it("says cancelled when the wallet reports a cancel in place of the batch", async () => {
    const cancel = `0x${"cc".repeat(32)}` as const
    publicClient.current = {
      getTransaction: vi.fn(async () => ({ hash: cancel, from: address, to: address, value: 0n, input: "0x", nonce: 3 })),
    }
    try {
      const waitForCallsStatus = vi.fn().mockResolvedValueOnce({ status: "failure", receipts: [{ transactionHash: cancel, blockNumber: 9n }] })
      const client = { account: { address }, chain: { id: 11155111 }, waitForCallsStatus } as never
      await expect(viemRouterWallet(client, 11155111, "atomic").batch!.waitForCalls!("b")).rejects.toThrow(SEND_CANCELLED)
    } finally {
      publicClient.current = null
    }
  })
})

const timedOut = (name: string) => Object.assign(new Error("Timed out"), { name })

describe("a sent transaction", () => {
  const hash = `0x${"ef".repeat(32)}` as const

  it("says still pending with its hash past the long wait, never a timeout read as failed", async () => {
    vi.useFakeTimers()
    try {
      const waitForTransactionReceipt = vi.fn(async ({ timeout }: { timeout: number }) => {
        vi.advanceTimersByTime(timeout)
        throw timedOut("WaitForTransactionReceiptTimeoutError")
      })
      const chain = viemRouterChain({ chain: { id: 11155111 }, waitForTransactionReceipt } as never)
      const error = await chain.waitForReceipt(hash).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(StillPendingError)
      expect(error).toMatchObject({ message: STILL_PENDING, hash })
      // Far past viem's own 180 s default.
      expect(waitForTransactionReceipt.mock.calls.reduce((sum, [args]) => sum + args.timeout, 0)).toBe(SEND_WAIT_MS)
    } finally {
      vi.useRealTimers()
    }
  })

  it("is held while a page follows it, and lands as a receipt", async () => {
    vi.useFakeTimers()
    try {
      let looks = 0
      const waitForTransactionReceipt = vi.fn(async ({ timeout }: { timeout: number }) => {
        if (++looks < 5) {
          vi.advanceTimersByTime(timeout)
          throw timedOut("WaitForTransactionReceiptTimeoutError")
        }
        expect(heldSend()).toMatchObject({ hash, chainId: 11155111 })
        return { status: "success", logs: [], blockNumber: 7n }
      })
      const chain = viemRouterChain({ chain: { id: 11155111 }, waitForTransactionReceipt } as never)
      const receipt = await followSend(() => chain.waitForReceipt(hash))
      expect(receipt).toMatchObject({ status: "success", blockNumber: 7n })
      expect(looks).toBe(5)
      expect(heldSend()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("a sent batch a page follows", () => {
  it("keeps asking the wallet past the long wait, without a hash, and records the hash once the chain lists it", async () => {
    vi.useFakeTimers()
    try {
      const found = `0x${"12".repeat(32)}` as const
      let pendingBlock: unknown[] = []
      const held: unknown[] = []
      let look = 0
      const waitForCallsStatus = vi.fn(async ({ timeout }: { timeout: number }) => {
        look += 1
        if (look >= 4) held.push(heldSend())
        // The chain lists its transaction while the page still follows it.
        if (look === 4) pendingBlock = [{ from: address, hash: found }]
        if (look < 5) {
          vi.advanceTimersByTime(timeout)
          throw timedOut("WaitForCallsStatusTimeoutError")
        }
        return { status: "success", receipts: [{ transactionHash: found, blockNumber: 9n }] }
      })
      publicClient.current = { getBlock: vi.fn(async () => ({ transactions: pendingBlock })) }
      const client = { account: { address }, chain: { id: 11155111 }, waitForCallsStatus } as never
      const onPending = vi.fn()
      const landed = await followSend(() => viemRouterWallet(client, 11155111, "atomic").batch!.waitForCalls!("b", onPending))
      expect(landed).toEqual({ status: "success", hashes: [found] })
      // Held with the batch id alone first (no hash for Activity yet), then with the hash the chain listed.
      expect(held[0]).toEqual(expect.objectContaining({ batchId: "b", chainId: 11155111 }))
      expect(held[0]).not.toHaveProperty("hash")
      expect(held[1]).toEqual(expect.objectContaining({ batchId: "b", hash: found }))
      expect(onPending).toHaveBeenCalledTimes(1)
      expect(onPending).toHaveBeenCalledWith(found)
      expect(heldSend()).toBeNull()
    } finally {
      publicClient.current = null
      resetChainProgress()
      vi.useRealTimers()
    }
  })

  it("says still pending without promising Activity when nothing follows it and no hash is known", async () => {
    vi.useFakeTimers()
    try {
      const waitForCallsStatus = vi.fn(async ({ timeout }: { timeout: number }) => {
        vi.advanceTimersByTime(timeout)
        throw timedOut("WaitForCallsStatusTimeoutError")
      })
      const client = { account: { address }, chain: { id: 11155111 }, waitForCallsStatus } as never
      const error = await viemRouterWallet(client, 11155111, "atomic").batch!.waitForCalls!("b").catch((e: unknown) => e)
      expect(error).toBeInstanceOf(StillPendingError)
      expect(error).toMatchObject({ message: STILL_PENDING_UNTRACKED, hash: undefined })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("a sent transaction the wallet changed", () => {
  const hash = `0x${"ef".repeat(32)}` as const
  const faster = `0x${"fa".repeat(32)}` as const
  const landedAs = (reason: string | null, transactionHash: string) =>
    vi.fn(async ({ onReplaced }: { onReplaced?: (r: { reason: string }) => void }) => {
      if (reason) onReplaced?.({ reason })
      return { status: "success", logs: [], blockNumber: 7n, transactionHash }
    })

  it("says cancelled when the wallet cancelled it, never successful", async () => {
    const chain = viemRouterChain({ chain: { id: 11155111 }, waitForTransactionReceipt: landedAs("cancelled", faster) } as never)
    await expect(chain.waitForReceipt(hash)).rejects.toThrow(SEND_CANCELLED)
  })

  it("says cancelled when another transaction took its place", async () => {
    const chain = viemRouterChain({ chain: { id: 11155111 }, waitForTransactionReceipt: landedAs("replaced", faster) } as never)
    await expect(chain.waitForReceipt(hash)).rejects.toThrow(SEND_CANCELLED)
    // A receipt of another hash with no word of a replacement is not this send's either.
    const silent = viemRouterChain({ chain: { id: 11155111 }, waitForTransactionReceipt: landedAs(null, faster) } as never)
    await expect(silent.waitForReceipt(hash)).rejects.toThrow(SEND_CANCELLED)
  })

  it("lands as the sped-up transaction, with its new hash", async () => {
    const chain = viemRouterChain({ chain: { id: 11155111 }, waitForTransactionReceipt: landedAs("repriced", faster) } as never)
    await expect(chain.waitForReceipt(hash)).resolves.toMatchObject({ status: "success", hash: faster })
  })
})

describe("a sent transaction whose reads fail or which is dropped", () => {
  const hash = `0x${"ef".repeat(32)}` as const

  it("keeps waiting after a rate limit or a dropped connection, and lands as its receipt", async () => {
    vi.useFakeTimers()
    try {
      const waitForTransactionReceipt = vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error("HTTP request failed. Status: 429"), { name: "HttpRequestError" }))
        .mockResolvedValueOnce({ status: "success", logs: [], blockNumber: 7n })
      const receipt = viemRouterChain({ chain: { id: 11155111 }, waitForTransactionReceipt } as never).waitForReceipt(hash)
      await vi.advanceTimersByTimeAsync(5_000)
      await expect(receipt).resolves.toMatchObject({ status: "success", blockNumber: 7n })
    } finally {
      vi.useRealTimers()
    }
  })

  it("says cancelled once its account's nonce passed it with no receipt of its own", async () => {
    vi.useFakeTimers()
    try {
      const reads = {
        chain: { id: 11155111 },
        waitForTransactionReceipt: vi.fn(async ({ timeout }: { timeout: number }) => {
          vi.advanceTimersByTime(timeout)
          throw timedOut("WaitForTransactionReceiptTimeoutError")
        }),
        getTransaction: vi.fn(async () => ({ hash, from: address, nonce: 5, blockNumber: null })),
        getTransactionCount: vi.fn(async () => 6),
        getTransactionReceipt: vi.fn(async () => Promise.reject(new Error("not found"))),
      }
      const error = await followSend(() => viemRouterChain(reads as never).waitForReceipt(hash)).catch((e: unknown) => e)
      expect(error).toMatchObject({ message: SEND_CANCELLED })
      expect(heldSend()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("is found gone once the node forgets it and its nonce stays free, never on the first look", async () => {
    vi.useFakeTimers()
    try {
      const reads = {
        getTransaction: vi.fn(async () => Promise.reject(new TransactionNotFoundError({ hash }))),
        getTransactionCount: vi.fn(async () => 4),
        getTransactionReceipt: vi.fn(async () => Promise.reject(new Error("not found"))),
      }
      const fate = sendFate(reads as never, hash, address)
      expect(await fate.check()).toBeNull()
      vi.advanceTimersByTime(60_000)
      expect(await fate.check()).toBeNull()
      vi.advanceTimersByTime(60_000)
      expect(await fate.check()).toBe("missing")
      expect(SEND_NOT_FOUND).toBe("Not found. Check your wallet.")
    } finally {
      vi.useRealTimers()
    }
  })

  it("is never gone while its account still has a transaction pending", async () => {
    vi.useFakeTimers()
    try {
      const reads = {
        getTransaction: vi.fn(async () => Promise.reject(new TransactionNotFoundError({ hash }))),
        getTransactionCount: vi.fn(async ({ blockTag }: { blockTag: string }) => (blockTag === "pending" ? 5 : 4)),
        getTransactionReceipt: vi.fn(async () => Promise.reject(new Error("not found"))),
      }
      const fate = sendFate(reads as never, hash, address)
      for (let look = 0; look < 6; look += 1) {
        expect(await fate.check()).toBeNull()
        vi.advanceTimersByTime(60_000)
      }
    } finally {
      vi.useRealTimers()
    }
  })
})
