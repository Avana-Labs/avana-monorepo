import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import {
  fundTestnetWallet,
  resetTestnetFundingForTests,
  testnetFundingState,
} from "@/app/lib/onboarding/testnet-funding"
import { FUNDING_NOTE_MS, TestnetFundingNotice } from "../testnet-funding-toast"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("@/app/lib/borrow-system/chain-refs", () => ({ refreshBorrowAccountsAfterFunding: vi.fn() }))
vi.mock("@/app/lib/lend-system/use-chain-lend-positions", () => ({ requestLendPositionsRefresh: vi.fn() }))
vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => ({ refreshWalletBalances: vi.fn() }))
let mode: NetworkModeId | null = "ethereum-sepolia"
vi.mock("@/app/lib/network-mode/client", () => ({ useNetworkMode: () => mode }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => ({ wallet: WALLET }) }))

const WALLET = "0xabc0000000000000000000000000000000000001"

function response(status: number, failed: string[] = []) {
  return new Response(JSON.stringify({ wallet: WALLET, grants: [], failed }), { status })
}

beforeEach(() => {
  mode = "ethereum-sepolia"
  resetTestnetFundingForTests()
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("testnet funding notice", () => {
  it("shows nothing until a grant starts", () => {
    render(<TestnetFundingNotice />)
    expect(screen.queryByTestId("testnet-funding-notice")).toBeNull()
  })

  it("follows the grant: sending (no close), then landed, closing itself", async () => {
    let answer: (value: Response) => void = () => undefined
    const request = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)))
    render(<TestnetFundingNotice />)
    let done: Promise<unknown> = Promise.resolve()
    act(() => {
      done = fundTestnetWallet(WALLET, request as unknown as typeof fetch)
    })
    expect(screen.getByTestId("testnet-funding-notice")).toHaveTextContent("Sending test funds to your wallet…")
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull()

    vi.useFakeTimers()
    await act(async () => {
      answer(response(201))
      await done
    })
    expect(screen.getByTestId("testnet-funding-notice")).toHaveTextContent("Your test funds are in your wallet.")
    act(() => vi.advanceTimersByTime(FUNDING_NOTE_MS))
    expect(screen.queryByTestId("testnet-funding-notice")).toBeNull()
  })

  it("offers Retry when the grant failed, and Retry asks the faucet again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(201)),
    )
    render(<TestnetFundingNotice />)
    // Only once the grant's own tries are used up.
    vi.useFakeTimers()
    await act(async () => {
      const done = fundTestnetWallet(WALLET, vi.fn(async () => response(500, ["ethereum"])) as unknown as typeof fetch)
      await vi.runAllTimersAsync()
      await done
    })
    vi.useRealTimers()
    expect(screen.getByTestId("testnet-funding-notice")).toHaveTextContent("Test funds could not be sent.")
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    })
    expect(fetch).toHaveBeenCalledWith("/api/faucet/grant", expect.objectContaining({ body: JSON.stringify({ chain: "ethereum" }) }))
    expect(testnetFundingState().status).toBe("funded")
  })

  it("says when the network has no faucet", async () => {
    render(<TestnetFundingNotice />)
    await act(async () => {
      await fundTestnetWallet(WALLET, vi.fn(async () => new Response("{}", { status: 404 })) as unknown as typeof fetch)
    })
    expect(screen.getByTestId("testnet-funding-notice")).toHaveTextContent("This network has no faucet yet.")
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(screen.queryByTestId("testnet-funding-notice")).toBeNull()
  })

  it("stays out of Sandbox", async () => {
    mode = "sandbox"
    render(<TestnetFundingNotice />)
    await act(async () => {
      void fundTestnetWallet(WALLET, vi.fn(async () => response(500)) as unknown as typeof fetch)
    })
    expect(screen.queryByTestId("testnet-funding-notice")).toBeNull()
  })
})
