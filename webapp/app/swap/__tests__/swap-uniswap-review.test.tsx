import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { useEffect, type ReactNode } from "react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { Address } from "viem"

// The app on Ethereum Sepolia: the swap chain's id is Sepolia's.
vi.mock("@/app/lib/chains", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/chains")>()),
  chainIds: () => ({ ethereum: 11155111, base: 84532 }),
}))

const V4_QUOTER: Address = "0x61B3f2011A92d183C7dbaDBdA940a7555Ccf9227"
// Sepolia's V4Quoter, mocked: 100 USDC buys 99.9 GHO.
vi.mock("@/app/lib/swap-system/swap-wallet", () => ({
  swapChain: () => ({
    readContract: async ({ address }: { address: string }) => {
      if (address !== V4_QUOTER) throw new Error("revert")
      return [99_900_000_000_000_000_000n, 90_000n]
    },
    latestBlockTimestamp: async () => 1_000n,
    call: async () => ({ ok: true, data: "0x" }),
    waitForReceipt: async () => ({ status: "success", logs: [] }),
    getCode: async () => "0x",
  }),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (value: string) => value }) }))
vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({ exact: (value: number) => `$${value.toFixed(2)}` }),
}))

import { SwapPageClient } from "@/app/swap/swap-page-client"
import { SwapSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useSwapSession } from "@/app/lib/swap-system/use-swap-session"
import { setSwapContracts } from "@/app/lib/swap-system/swap-contracts-sync"
import { setRouterAddresses } from "@/app/lib/routers/router-addresses"

const SEPOLIA = 11155111
const UR: Address = "0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b"
const PERMIT2: Address = "0x000000000022D473030F116dDEE9F6B43aC78BA3"
const USDC: Address = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"
const GHO: Address = "0xc4bF5CbDaBE595361438F8c6a187bDc330539c60"
const ZERO: Address = "0x0000000000000000000000000000000000000000"
const WALLET = "0x00000000000000000000000000000000000000aa"

/** The app's swap session as the providers mount it, with the wallet's USDC handed in. */
function SepoliaSwap({ children }: { children: ReactNode }) {
  const swap = useSwapSession({ walletId: WALLET })
  const { hydrateBalances } = swap
  useEffect(() => {
    hydrateBalances([{ id: `${WALLET}:usdc`, walletId: WALLET, assetId: "usdc", amount: 1_000, sourceType: "wallet" }])
  }, [hydrateBalances])
  return <SwapSessionContext.Provider value={swap}>{children}</SwapSessionContext.Provider>
}

beforeAll(async () => {
  await import("@/app/components/action-page/action-review-stage")
  setSwapContracts({
    chainId: SEPOLIA,
    tokens: [
      { symbol: "USDC", address: USDC },
      { symbol: "GHO", address: GHO },
    ],
    feeRecipient: "0x00000000000000000000000000000000000000fe",
    venues: [{ venue: "uniswap-v4", router: UR, quoter: V4_QUOTER }],
    pools: [{ venue: "uniswap-v4", currency0: USDC, currency1: GHO, fee: 100, tickSpacing: 1, hooks: ZERO }],
  })
  setRouterAddresses([{ chainId: SEPOLIA, borrowRouter: ZERO, actionRouter: ZERO, permit2: PERMIT2 }])
})

afterEach(cleanup)

// A11 (Josue): on Ethereum Sepolia the swap UI is unchanged and only the provider differs.
describe("the Swap review on Ethereum Sepolia", () => {
  it("quotes through Uniswap and names it as the provider", async () => {
    render(
      <SepoliaSwap>
        <SwapPageClient initialFrom="usdc" initialTo="gho" />
      </SepoliaSwap>,
    )
    fireEvent.change(await screen.findByLabelText("Sell"), { target: { value: "100" } })
    // The button turns into the swap itself ("Swap 1 ETH") once the quote is in.
    const review = screen.getByTestId("action-footer-primary")
    await waitFor(() => expect(review).toHaveAttribute("data-look", "ready"))
    fireEvent.click(review)

    const stage = await screen.findByTestId("action-review-stage")
    expect(within(stage).getByTestId("metric-provider")).toHaveTextContent("Uniswap Router")
    expect(within(stage).queryByText("CoW Protocol")).toBeNull()
  })

  // Sepolia E2E (8 Dec 2026): Buy stayed empty while typing, and an unsupported pair offered "Try again".
  it("quotes Buy as soon as Sell has a number, even past the balance", async () => {
    render(
      <SepoliaSwap>
        <SwapPageClient initialFrom="usdc" initialTo="gho" />
      </SepoliaSwap>,
    )
    fireEvent.change(await screen.findByLabelText("Sell"), { target: { value: "5000" } })
    await waitFor(() => expect(Number((screen.getByLabelText("Buy") as HTMLInputElement).value.replace(/,/g, ""))).toBeGreaterThan(0))
    expect(screen.queryByRole("button", { name: "Review" })).toBeNull()
  })

  it("shows an unsupported pair as a disabled button, never Try again", async () => {
    render(
      <SepoliaSwap>
        <SwapPageClient initialFrom="usdc" initialTo="link" />
      </SepoliaSwap>,
    )
    fireEvent.change(await screen.findByLabelText("Sell"), { target: { value: "100" } })
    // The button says it; no text on the card.
    expect(await screen.findByRole("button", { name: "Pair unavailable" })).toBeDisabled()
    expect(screen.queryByText("Pair not supported")).toBeNull()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })
})
