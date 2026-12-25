import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import {
  fundTestnetWallet,
  resetTestnetFundingForTests,
  testnetFundingState,
} from "@/app/lib/onboarding/testnet-funding"
import { TestnetFundingNotice } from "../testnet-funding-toast"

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
})
