import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { SwapPageClient } from "@/app/actions/swap/swap-page-client"
import { SwapSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { resetAppSettingsForTests, setAppSettings } from "@/app/lib/settings/app-settings"
import type { SwapQuoteRequest } from "@/app/lib/swap-system/quote-types"
import { formatTokenAmount } from "@/app/lib/format"
import { MockSwapProvider } from "@sandbox/app/lib/swap-system/quote-provider"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (value: string) => value }) }))
vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({ exact: (value: number) => `$${value.toFixed(2)}` }),
}))

const WALLET = "sandbox-wallet"
// The Sandbox's own quote engine (the one its server quote and recordSwap share), on its chain.
const engine = new MockSwapProvider()

type Request = Omit<SwapQuoteRequest, "walletId">

function sandboxSession(requests: Request[]) {
  const quote = async (request: Request) => {
    requests.push(request)
    return engine.getQuote({ ...request, chainId: 1, walletId: WALLET })
  }
  return {
    walletId: WALLET,
    isHydrated: true,
    swapsAvailable: true,
    walletBalances: [{ id: `${WALLET}:eth`, walletId: WALLET, assetId: "eth", amount: 5, sourceType: "wallet" }],
    transactionHistory: [],
    getQuote: quote,
    getIndicativeQuote: quote,
    requiresApproval: () => false,
    approve: vi.fn(),
    executeSwap: vi.fn(),
    hydrateBalances: vi.fn(),
  } as never
}

function renderSwap(requests: Request[]) {
  return render(
    <SwapSessionContext.Provider value={sandboxSession(requests)}>
      <SwapPageClient initialFrom="eth" initialTo="usdc" />
    </SwapSessionContext.Provider>,
  )
}

async function openReview() {
  // The button turns into the swap itself ("Swap 1 ETH") once the quote is in.
  const review = screen.getByTestId("action-footer-primary")
  await waitFor(() => expect(review).toHaveAttribute("data-look", "ready"))
  fireEvent.click(review)
  const stage = await screen.findByTestId("action-review-stage")
  // Max slippage is one of the two longer rows, shown flat with no "Show more".
  return stage
}

const minimumFor = async (slippageBps: number) =>
  (await engine.getQuote({ walletId: WALLET, chainId: 1, inputAssetId: "eth", outputAssetId: "usdc", inputAmount: 1, slippageBps }))
    .minimumOutputAmount

beforeAll(async () => {
  // next/dynamic loads the review on first use; load it up front so the test waits on the quote only.
  await import("@/app/components/action-page/action-review-stage")
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  resetAppSettingsForTests()
})

describe("Swap slippage comes from Settings only", () => {
  it("has no slippage gear in the form", () => {
    renderSwap([])
    expect(screen.queryByTestId("action-settings-trigger")).toBeNull()
    expect(screen.queryByText("Max slippage")).toBeNull()
  })

  it("quotes at the Max slippage set in Settings and shows its minimum received on the review", async () => {
    setAppSettings({ slippageBps: 150 })
    const requests: Request[] = []
    renderSwap(requests)
    fireEvent.change(screen.getByLabelText("Sell"), { target: { value: "1" } })

    await waitFor(() => expect(requests.length).toBeGreaterThan(0))
    expect(requests.at(-1)).toMatchObject({ inputAssetId: "eth", outputAssetId: "usdc", slippageBps: 150, autoSlippage: false })

    const review = await openReview()
    const expected = await minimumFor(150)
    expect(within(review).getByTestId("metric-minimum-received")).toHaveTextContent(`${formatTokenAmount(expected)} USDC`)
    const more = within(review).queryByTestId("action-summary-more-toggle")
    if (more) fireEvent.click(more)
    expect(within(review).getByTestId("metric-max-slippage")).toHaveTextContent("1.50%")
  })

  it("quotes again at Auto when Settings goes back to Auto, and the review follows", async () => {
    setAppSettings({ slippageBps: 150 })
    const requests: Request[] = []
    renderSwap(requests)
    fireEvent.change(screen.getByLabelText("Sell"), { target: { value: "1" } })
    await openReview()

    // A change in the header's Settings drops the reviewed quote: the form asks again at the new slippage.
    act(() => setAppSettings({ slippageBps: null }))
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ slippageBps: 50, autoSlippage: true }))

    const review = await openReview()
    const expected = await minimumFor(50)
    expect(within(review).getByTestId("metric-minimum-received")).toHaveTextContent(`${formatTokenAmount(expected)} USDC`)
    const more = within(review).queryByTestId("action-summary-more-toggle")
    if (more) fireEvent.click(more)
    expect(within(review).getByTestId("metric-max-slippage")).toHaveTextContent("Auto · 0.50%")
  })
})
