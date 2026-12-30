import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  fundTestnetWallet,
  grantLines,
  resetTestnetFundingForTests,
  retryTestnetFunding,
  TESTNET_FUNDING_STORAGE_KEY,
  testnetFundingState,
} from "../testnet-funding"

// Refreshes after a grant read the chain; they are not under test here.
vi.mock("@/app/lib/borrow-system/chain-refs", () => ({ refreshBorrowAccountsAfterFunding: vi.fn() }))
vi.mock("@/app/lib/lend-system/use-chain-lend-positions", () => ({ requestLendPositionsRefresh: vi.fn() }))
vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => ({ refreshWalletBalances: vi.fn() }))

const WALLET = "0xAbC0000000000000000000000000000000000001"
const KEY = WALLET.toLowerCase()

function faucet(status: number, body: unknown = { wallet: KEY, grants: [], failed: [] }) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }))
}

/** Runs a grant to its end, its own tries included, without waiting for them. */
async function settled<T>(start: () => T): Promise<Awaited<T>> {
  vi.useFakeTimers()
  try {
    const done = start()
    await vi.runAllTimersAsync()
    return await done
  } finally {
    vi.useRealTimers()
  }
}

function saved() {
  return JSON.parse(localStorage.getItem(TESTNET_FUNDING_STORAGE_KEY) ?? "null")
}

beforeEach(() => {
  resetTestnetFundingForTests()
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(() => vi.useRealTimers())

describe("testnet funding (Enter the testnet)", () => {
  it("asks the webapp's faucet route once, for Ethereum Sepolia only, and lands funded on 201", async () => {
    const request = faucet(201)
    const done = fundTestnetWallet(WALLET, request)
    expect(testnetFundingState()).toEqual({ status: "funding", wallet: KEY })
    expect(saved()).toEqual({ wallet: KEY, status: "funding" })
    expect(await done).toEqual({ status: "funded", wallet: KEY })
    expect(request).toHaveBeenCalledTimes(1)
    // Only the testnet's network: Base Sepolia's grant is no longer requested.
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(
      "/api/faucet/grant",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ chain: "ethereum" }) }),
    )
    expect(saved()).toBeNull()
  })

  it("counts 200 (every network granted already) as funded: a second grant is safe", async () => {
    const request = faucet(200, { wallet: KEY, grants: [{ chain: "ethereum" }], failed: [] })
    expect(await fundTestnetWallet(WALLET, request)).toEqual({ status: "funded", wallet: KEY })
  })

  // The window's capture: a page load cut the two-minute grant's answer, the grant was saved as failed, and
  // the funded wallet read "Test funds could not be sent."
  it("calls a grant whose answer was lost funded when the faucet recorded it", async () => {
    const request = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") throw new TypeError("Failed to fetch")
      return new Response(JSON.stringify({ chain: "ethereum", wallet: KEY }), { status: 200 })
    })
    expect(await fundTestnetWallet(WALLET, request as unknown as typeof fetch)).toEqual({ status: "funded", wallet: KEY })
    expect(request).toHaveBeenCalledWith("/api/faucet/grant?chain=ethereum", expect.objectContaining({ cache: "no-store" }))
  })

  it("still fails a grant whose answer was lost when the faucet has no record of it", async () => {
    const request = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") throw new TypeError("Failed to fetch")
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 })
    })
    expect(await settled(() => fundTestnetWallet(WALLET, request as unknown as typeof fetch))).toEqual({
      status: "failed",
      wallet: KEY,
      reason: "The connection dropped before your test funds arrived.",
    })
  })

  it("fails on 500 or a failed network, and Retry asks again", async () => {
    expect(await settled(() => fundTestnetWallet(WALLET, faucet(500, { wallet: KEY, grants: [], failed: ["ethereum"] })))).toEqual({
      status: "failed",
      wallet: KEY,
      reason: "Test funds could not be sent.",
    })
    expect(saved()).toEqual({ wallet: KEY, status: "failed" })
    const again = faucet(201)
    expect(await retryTestnetFunding(again)).toEqual({ status: "funded", wallet: KEY })
    expect(again).toHaveBeenCalledTimes(1)
    expect(saved()).toBeNull()

    resetTestnetFundingForTests()
    expect(await settled(() => fundTestnetWallet(WALLET, faucet(201, { wallet: KEY, grants: [], failed: ["ethereum"] })))).toEqual({
      status: "failed",
      wallet: KEY,
      reason: "Test funds could not be sent.",
    })
  })

  it("does not ask twice while a grant runs", async () => {
    const request = faucet(201)
    const first = fundTestnetWallet(WALLET, request)
    const second = fundTestnetWallet(WALLET, request)
    expect(second).toBe(first)
    await first
    expect(request).toHaveBeenCalledTimes(1)
  })
})

/** A streamed grant answer, as the route sends it. */
function stream(events: object[], result: { status: number; body: unknown }) {
  const text = [...events.map((e) => ({ type: "progress", ...e })), { type: "result", ...result }].map((e) => JSON.stringify(e)).join("\n")
  return new Response(text, { status: 200, headers: { "content-type": "application/x-ndjson" } })
}

describe("the grant's lines", () => {
  const V4 = "USDC / DAI · Uniswap v4 LP"
  const V2 = "USDC / DAI · Uniswap v2 LP"
  const steps = (v2Failed: boolean) => [
    { step: "gas", detail: "topped up", txHash: "0x1" },
    { step: "token USDC", detail: "sent", txHash: "0x2" },
    { step: V4, detail: "minted", txHash: "0x3" },
    { step: V2, detail: v2Failed ? "The pool refused it" : "minted", ...(v2Failed ? { failed: true } : {}) },
  ]

  // Try again cleared the list, and every row read "Waiting for a block" again.
  it("keeps received lines received on Retry, and runs only the missing one again", async () => {
    const first = vi.fn(async () =>
      stream(
        [
          ...["gas", "token USDC", V4, V2].map((line) => ({ line, phase: "queued" })),
          { line: "gas", phase: "confirmed", txHash: "0x1" },
          { line: "token USDC", phase: "confirmed", txHash: "0x2" },
          { line: V4, phase: "confirmed", txHash: "0x3" },
          { line: V2, phase: "sending" },
          { line: V2, phase: "failed", reason: "The pool refused it" },
        ],
        { status: 200, body: { steps: steps(true) } },
      ),
    )
    expect(await settled(() => fundTestnetWallet(WALLET, first))).toEqual({ status: "failed", wallet: KEY, lines: [V2], partial: true })
    expect(grantLines().map((l) => [l.line, l.phase])).toEqual([["gas", "confirmed"], ["token USDC", "confirmed"], [V4, "confirmed"], [V2, "failed"]])
    expect(grantLines().at(-1)?.reason).toBe("The pool refused it")

    let release: (r: Response) => void = () => undefined
    const again = retryTestnetFunding(vi.fn(() => new Promise<Response>((resolve) => (release = resolve))))
    expect(grantLines().map((l) => l.phase)).toEqual(["confirmed", "confirmed", "confirmed", "queued"])
    release(stream([{ line: "gas", phase: "queued" }, { line: V2, phase: "confirmed" }], { status: 200, body: { steps: steps(false) } }))
    expect(await again).toEqual({ status: "funded", wallet: KEY })
    expect(grantLines().map((l) => l.phase)).toEqual(["confirmed", "confirmed", "confirmed", "confirmed"])
  })

  // A repeat grant lists only what it sent again: an LP alone missing still leaves the wallet able to act.
  it("calls LPs or stakes alone missing partial, and keeps that for the next page's quiet asks", async () => {
    const request = faucet(200, { steps: [{ step: "gas", detail: "held", kept: true }, { step: V2, detail: "Network is busy", failed: true }, { step: "stake GHO", detail: "Network is busy", failed: true }] })
    expect(await settled(() => fundTestnetWallet(WALLET, request))).toEqual({ status: "failed", wallet: KEY, lines: [V2, "stake GHO"], partial: true })
    expect(saved()).toEqual({ wallet: KEY, status: "failed", partial: true })
    // Gas or a token missing is not partial: the wallet cannot act yet.
    resetTestnetFundingForTests()
    const noToken = faucet(200, { steps: [{ step: "gas", detail: "sent" }, { step: "token USDC", detail: "Faucet is out of stock", failed: true }] })
    expect(await settled(() => fundTestnetWallet(WALLET, noToken))).toEqual({ status: "failed", wallet: KEY, lines: ["token USDC"] })
  })

  it("stops asking for a wallet once another one's grant took its place", async () => {
    vi.useFakeTimers()
    const failing = faucet(500, {})
    const first = fundTestnetWallet(WALLET, failing)
    await vi.advanceTimersByTimeAsync(100)
    const asked = failing.mock.calls.length
    const second = fundTestnetWallet("0x0000000000000000000000000000000000000002", faucet(201))
    await vi.runAllTimersAsync()
    await Promise.all([first, second])
    expect(failing.mock.calls.length).toBeLessThanOrEqual(asked + 1)
    expect(testnetFundingState()).toEqual({ status: "funded", wallet: "0x0000000000000000000000000000000000000002" })
  })
})
