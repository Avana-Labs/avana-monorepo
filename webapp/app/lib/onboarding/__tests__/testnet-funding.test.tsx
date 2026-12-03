import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  consumeEnterTestnetIntent,
  dismissTestnetFunding,
  fundTestnetWallet,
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
    expect(await fundTestnetWallet(WALLET, request as unknown as typeof fetch)).toEqual({ status: "failed", wallet: KEY })
  })

  it("fails on 500 or a failed network, and Retry asks again", async () => {
    expect(await fundTestnetWallet(WALLET, faucet(500, { wallet: KEY, grants: [], failed: ["ethereum"] }))).toEqual({
      status: "failed",
      wallet: KEY,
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
    })
  })

  it("fails when the faucet route is unreachable", async () => {
    const request = vi.fn(async () => {
      throw new TypeError("Failed to fetch")
    })
    expect(await fundTestnetWallet(WALLET, request)).toEqual({ status: "failed", wallet: KEY })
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
