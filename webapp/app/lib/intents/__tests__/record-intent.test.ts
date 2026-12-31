import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  hasClient: true,
  session: null as { wallet: string } | null,
  mutation: vi.fn(async (..._args: unknown[]) => ({})),
  client: true,
}))

vi.mock("@/app/lib/convex/has-convex-client", () => ({
  get hasConvexClient() {
    return state.hasClient
  },
}))
vi.mock("@/app/lib/siwe/auth-store", () => ({ getSiweSession: () => state.session }))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({
  getSiweConvexClient: () => (state.client ? { mutation: state.mutation } : null),
}))

import { recordReplacedIntent, recordSentHashes, recordSubmittedIntent } from "@/app/lib/intents/record-intent"

const WALLET = "0x00000000000000000000000000000000000000Aa"
const HASH = `0x${"AB".repeat(32)}` as const
const args = { chainId: 31337, wallet: WALLET, txHash: HASH, kind: "borrow" }

beforeEach(() => {
  state.hasClient = true
  state.client = true
  state.session = { wallet: WALLET.toLowerCase() }
  state.mutation.mockReset()
  state.mutation.mockResolvedValue({})
})

describe("recording a sent transaction", () => {
  it("sends the hash, chain and kind for the signed-in wallet, with the hash in lower case", async () => {
    await recordSubmittedIntent(args)
    expect(state.mutation).toHaveBeenCalledTimes(1)
    expect(state.mutation.mock.calls[0]![1]).toEqual({
      wallet: WALLET.toLowerCase(),
      chainId: 31337,
      txHash: HASH.toLowerCase(),
      kind: "borrow",
    })
  })

  it("sends nothing without a sign-in session, with a session of another wallet, without a deployment or a client", async () => {
    state.session = null
    await recordSubmittedIntent(args)
    state.session = { wallet: "0x00000000000000000000000000000000000000bb" }
    await recordSubmittedIntent(args)
    state.session = { wallet: WALLET.toLowerCase() }
    state.hasClient = false
    await recordSubmittedIntent(args)
    state.hasClient = true
    state.client = false
    await recordSubmittedIntent(args)
    expect(state.mutation).not.toHaveBeenCalled()
  })

  it.each([
    "Your request timed out performing too many system operations.",
    '{"code":"AuthProviderDiscoveryFailed","message":"Auth provider discovery failed"}',
  ])("retries transient recording failures with the same signed hash (%s)", async (message) => {
    vi.useFakeTimers()
    try {
      state.mutation.mockRejectedValueOnce(new Error(message))
      const done = recordSubmittedIntent(args)
      await vi.runAllTimersAsync()
      await done
      expect(state.mutation).toHaveBeenCalledTimes(2)
      expect(state.mutation.mock.calls[1]).toEqual(state.mutation.mock.calls[0])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("recording the hashes of a sent action", () => {
  it("records each hash, skips missing ones and never throws", () => {
    const record = vi.fn(async () => {
      throw new Error("down")
    })
    expect(() =>
      recordSentHashes(record, {
        chainId: 1,
        wallet: WALLET,
        kind: "swap",
        hashes: [HASH, null, undefined, `0x${"cd".repeat(32)}`],
      }),
    ).not.toThrow()
    expect(record).toHaveBeenCalledTimes(2)
    expect(record).toHaveBeenCalledWith({ chainId: 1, wallet: WALLET, txHash: HASH, kind: "swap" })
  })
})

describe("recording a transaction the wallet replaced", () => {
  const FASTER = `0x${"CD".repeat(32)}` as const

  it("names the first hash and the one in its place, in lower case, for the signed-in wallet", async () => {
    await recordReplacedIntent({ chainId: 31337, txHash: HASH, by: FASTER })
    expect(state.mutation.mock.calls[0]![1]).toEqual({
      wallet: WALLET.toLowerCase(),
      chainId: 31337,
      txHash: HASH.toLowerCase(),
      by: FASTER.toLowerCase(),
    })
    await recordReplacedIntent({ chainId: 31337, txHash: HASH })
    expect(state.mutation.mock.calls[1]![1]).toEqual({ wallet: WALLET.toLowerCase(), chainId: 31337, txHash: HASH.toLowerCase() })
  })

  it("sends nothing without a sign-in session and never throws", async () => {
    state.session = null
    await recordReplacedIntent({ chainId: 31337, txHash: HASH })
    state.session = { wallet: WALLET.toLowerCase() }
    state.mutation.mockRejectedValueOnce(new Error("down"))
    await expect(recordReplacedIntent({ chainId: 31337, txHash: HASH })).resolves.toBeUndefined()
    expect(state.mutation).toHaveBeenCalledTimes(1)
  })
})
