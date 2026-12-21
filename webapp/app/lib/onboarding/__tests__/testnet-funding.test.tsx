import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  consumeEnterTestnetIntent,
  dismissTestnetFunding,
  fundTestnetWallet,
  grantLines,
  markEnterTestnetIntent,
  resetTestnetFundingForTests,
  resumeTestnetFunding,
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
    // Only the testnet's network: Base Sepolia's grant is no longer requested (Josue, 2 Dec 2026).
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

  // Empty-states capture (2 Dec 2026): the faucet still served Base Sepolia, its grant failed (500), and a funded wallet
  // read "Test funds could not be sent." Only the app's own networks count.
  it("calls a grant funded when only a network the app does not run on failed", async () => {
    const request = faucet(500, { wallet: KEY, grants: [{ chain: "ethereum" }], failed: ["base"] })
    expect(await fundTestnetWallet(WALLET, request, ["ethereum"])).toEqual({ status: "funded", wallet: KEY })
  })

  // The window's capture (2 Dec 2026): a page load cut the two-minute grant's answer, the grant was saved as failed, and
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
    expect(await fundTestnetWallet(WALLET, request as unknown as typeof fetch)).toEqual({
      status: "failed",
      wallet: KEY,
      reason: "The connection dropped before your test funds arrived.",
    })
  })

  it("fails on 500 or a failed network, and Retry asks again", async () => {
    expect(await fundTestnetWallet(WALLET, faucet(500, { wallet: KEY, grants: [], failed: ["ethereum"] }))).toEqual({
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
    expect(await fundTestnetWallet(WALLET, faucet(201, { wallet: KEY, grants: [], failed: ["ethereum"] }))).toEqual({
      status: "failed",
      wallet: KEY,
      reason: "Test funds could not be sent.",
    })
  })

  it("fails when the faucet route is unreachable", async () => {
    const request = vi.fn(async () => {
      throw new TypeError("Failed to fetch")
    })
    expect(await fundTestnetWallet(WALLET, request)).toMatchObject({ status: "failed", wallet: KEY })
  })

  it("says so when this deployment has no faucet (404)", async () => {
    expect(await fundTestnetWallet(WALLET, faucet(404, { error: "no faucet on this network" }))).toEqual({
      status: "unavailable",
      wallet: KEY,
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

  it("resumes a grant a reload interrupted, and shows Retry for one that failed", async () => {
    localStorage.setItem(TESTNET_FUNDING_STORAGE_KEY, JSON.stringify({ wallet: KEY, status: "funding" }))
    const request = faucet(200)
    resumeTestnetFunding(WALLET, request)
    expect(request).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(testnetFundingState().status).toBe("funded"))

    // A saved failure asks the faucet's record first: none (404) shows Retry, and no new grant is sent.
    resetTestnetFundingForTests()
    localStorage.setItem(TESTNET_FUNDING_STORAGE_KEY, JSON.stringify({ wallet: KEY, status: "failed" }))
    const none = faucet(404, { error: "not found" })
    resumeTestnetFunding(WALLET, none)
    await vi.waitFor(() => expect(testnetFundingState()).toEqual({ status: "failed", wallet: KEY }))
    expect(none).toHaveBeenCalledTimes(1)
    expect(none).toHaveBeenCalledWith("/api/faucet/grant?chain=ethereum", expect.objectContaining({ cache: "no-store" }))

    // A saved failure whose grant the faucet recorded after all reads funded.
    resetTestnetFundingForTests()
    localStorage.setItem(TESTNET_FUNDING_STORAGE_KEY, JSON.stringify({ wallet: KEY, status: "failed" }))
    resumeTestnetFunding(WALLET, faucet(200, { chain: "ethereum", wallet: KEY }))
    await vi.waitFor(() => expect(testnetFundingState()).toEqual({ status: "funded", wallet: KEY }))

    // Another wallet's saved grant is not this one's.
    resetTestnetFundingForTests()
    resumeTestnetFunding("0x0000000000000000000000000000000000000002", none)
    expect(testnetFundingState()).toEqual({ status: "idle" })
  })

  it("closes a landed note but never a running grant", async () => {
    const request = faucet(201)
    const done = fundTestnetWallet(WALLET, request)
    dismissTestnetFunding()
    expect(testnetFundingState().status).toBe("funding")
    await done
    dismissTestnetFunding()
    expect(testnetFundingState()).toEqual({ status: "idle" })
  })

  it("remembers a click made before sign-in for ten minutes, once", () => {
    markEnterTestnetIntent(1_000)
    expect(consumeEnterTestnetIntent(1_000 + 60_000)).toBe(true)
    expect(consumeEnterTestnetIntent(1_000 + 60_000)).toBe(false)
    markEnterTestnetIntent(1_000)
    expect(consumeEnterTestnetIntent(1_000 + 11 * 60_000)).toBe(false)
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

  // S7-05: Try again cleared the list, and every row read "Waiting for a block" again.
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
    expect(await fundTestnetWallet(WALLET, first)).toEqual({ status: "failed", wallet: KEY, lines: [V2], partial: true })
    expect(grantLines().map((l) => [l.line, l.phase])).toEqual([["gas", "confirmed"], ["token USDC", "confirmed"], [V4, "confirmed"], [V2, "failed"]])
    expect(grantLines().at(-1)?.reason).toBe("The pool refused it")

    let release: (r: Response) => void = () => undefined
    const again = retryTestnetFunding(vi.fn(() => new Promise<Response>((resolve) => (release = resolve))))
    expect(grantLines().map((l) => l.phase)).toEqual(["confirmed", "confirmed", "confirmed", "queued"])
    release(stream([{ line: "gas", phase: "queued" }, { line: V2, phase: "confirmed" }], { status: 200, body: { steps: steps(false) } }))
    expect(await again).toEqual({ status: "funded", wallet: KEY })
    expect(grantLines().map((l) => l.phase)).toEqual(["confirmed", "confirmed", "confirmed", "confirmed"])
  })

  it("is not partial without gas or tokens, and never shows a raw error of an old record", async () => {
    const body = { steps: [{ step: "gas", detail: "429 https://node.example/key", failed: true }, { step: "token USDC", detail: "sent" }] }
    expect(await fundTestnetWallet(WALLET, faucet(200, body))).toEqual({ status: "failed", wallet: KEY, lines: ["gas"] })
    expect(grantLines()[0]).toMatchObject({ phase: "failed", reason: "Network is busy" })
  })

  it("names why a grant could not start, and asks a busy faucet again by itself", async () => {
    vi.useFakeTimers()
    const busy = vi.fn(async () => new Response("{}", { status: 503 }))
    const done = fundTestnetWallet(WALLET, busy)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await done).toMatchObject({ status: "failed", reason: "The faucet is busy with other wallets. Try again in a minute." })
    expect(busy).toHaveBeenCalledTimes(4)
    expect(await fundTestnetWallet(WALLET, faucet(401, {}))).toMatchObject({ reason: "Your sign-in expired.", signIn: true })
    expect(await fundTestnetWallet(WALLET, faucet(500, { failedStep: "gas" }))).toMatchObject({ reason: "The test ETH could not be sent." })
  })
})
