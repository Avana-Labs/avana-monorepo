import { lazy, Suspense, type ComponentType } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { HomeSwapAction } from "../home-swap-action"
import { AvanaSessionsProvider } from "@/app/lib/avana-session/chain-sessions-provider"
import { TransactAccessContext } from "@/app/lib/transact-access"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import { SwapSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { sandboxSwapCalls } from "@/app/lib/sandbox-mode/swap-bridge"
import { MockSwapProvider } from "@sandbox/app/lib/swap-system/quote-provider"

const { loadPicker } = vi.hoisted(() => ({ loadPicker: vi.fn() }))
vi.mock("next/dynamic", () => ({
  default: (loader: () => Promise<ComponentType>) => {
    const Component = lazy(async () => {
      const component = await loader()
      // Other on-demand parts (the main button's gas read) load at first render; only the picker counts here.
      if (component.name === "SwapAssetPickerDialog") loadPicker()
      return { default: component }
    })
    return function DynamicPicker(props: Record<string, unknown>) {
      return (
        <Suspense fallback={null}>
          <Component {...props} />
        </Suspense>
      )
    }
  },
}))
// The form's own pieces (picker, quote summary, stages) are preloaded components: here each loads when first drawn,
// inside its own boundary, so the test still sees the picker's code load only once it is opened.
vi.mock("@/app/components/preloaded-component", () => ({
  preloadedComponent: (load: () => Promise<ComponentType>) => {
    const Component = lazy(async () => {
      const component = await load()
      if (component.name === "SwapAssetPickerDialog") loadPicker()
      return { default: component }
    })
    return Object.assign(
      function Preloaded(props: Record<string, unknown>) {
        return (
          <Suspense fallback={null}>
            <Component {...props} />
          </Suspense>
        )
      },
      { preload: async () => undefined },
    )
  },
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value }),
}))
vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({
    exact: (value: number) => `$${value.toFixed(2)}`,
    price: (value: number) => `$${value.toFixed(2)}`,
  }),
}))
afterEach(() => cleanup())

it("loads the asset picker on demand and preserves sell/buy selection across openings", async () => {
  render(
    <AvanaSessionsProvider walletId="demo-wallet">
      <HomeSwapAction />
    </AvanaSessionsProvider>,
  )
  expect(loadPicker).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: /^Sell asset/ }))
  const sellDialog = await screen.findByRole("dialog")
  fireEvent.click(within(sellDialog).getByRole("option", { name: "Ether (ETH)" }))
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: /^Sell asset/ })).toHaveTextContent("ETH")

  fireEvent.click(screen.getByRole("button", { name: /^Buy asset/ }))
  const buyDialog = await screen.findByRole("dialog")
  fireEvent.click(within(buyDialog).getByRole("option", { name: "USD Coin (USDC)" }))
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: /^Buy asset/ })).toHaveTextContent("USDC")
  expect(loadPicker).toHaveBeenCalledTimes(1)
})

it("previews a guest swap at oracle prices without loading a wallet session", async () => {
  render(
    <TransactAccessContext.Provider value="guest">
      <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
        <HomeSwapAction />
      </TokenPricesContext.Provider>
    </TransactAccessContext.Provider>,
  )
  const cta = screen.getByTestId("action-footer-primary")
  expect(cta).toHaveTextContent("Get Started")
  // A guest has no wallet: no balance line, never "Balance: 0".
  expect(screen.queryByText(/balance:/i)).toBeNull()
  expect(cta).toHaveAttribute("href", "/portfolio")
  fireEvent.click(screen.getByRole("button", { name: /^Buy asset/ }))
  const picker = await screen.findByRole("dialog")
  fireEvent.click(within(picker).getByRole("option", { name: "USD Coin (USDC)" }))
  fireEvent.change(screen.getByRole("textbox", { name: "Sell" }), { target: { value: "0.5" } })
  // $1,500 at oracle prices, less the 0.1% Avana fee a quote takes from the tokens bought; the fee line reads that 1.50 USDC, in its token as every action.
  expect(screen.getByRole("textbox", { name: "Buy" })).toHaveValue("1,498.50")
  expect(screen.getByText("Estimate at oracle prices")).toBeInTheDocument()
  expect((await screen.findAllByTestId("action-details-closed")).at(-1)).toHaveTextContent("Avana fee 1.50 USDC")
})

it("pins the Swap button to a phone's or tablet's bottom on Trade, with room kept under the form, and only that one button", () => {
  render(
    <TransactAccessContext.Provider value="guest">
      <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
        <HomeSwapAction />
      </TokenPricesContext.Provider>
    </TransactAccessContext.Provider>,
  )
  const bars = screen.getAllByTestId("action-footer")
  expect(bars).toHaveLength(1)
  // Fixed below 1024 px (phones and tablets); from lg up it stays under the card.
  expect(bars[0]).toHaveAttribute("data-pinned", "true")
  expect(bars[0]!.className).toContain("max-lg:fixed")
  expect(bars[0]!.className).not.toContain("md:static")
  expect(within(bars[0]!).getByTestId("action-footer-primary")).toHaveTextContent("Get Started")
  expect(screen.getByTestId("swap-pinned-button-room").className).toContain("lg:hidden")
})

it("keeps no second room on /actions/swap, whose page already keeps it", async () => {
  const { PhonePinnedButtonContext } = await import("@/app/components/action-page/phone-pinned-button")
  render(
    <TransactAccessContext.Provider value="guest">
      <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
        <PhonePinnedButtonContext.Provider value>
          <HomeSwapAction />
        </PhonePinnedButtonContext.Provider>
      </TokenPricesContext.Provider>
    </TransactAccessContext.Provider>,
  )
  expect(screen.getByTestId("action-footer")).toHaveAttribute("data-pinned", "true")
  expect(screen.queryByTestId("swap-pinned-button-room")).toBeNull()
})

// No fee or gas line under the button before an amount; it lands with the amount in the room held for it.
it("shows no fee or gas line before an amount", async () => {
  render(
    <TransactAccessContext.Provider value="guest">
      <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
        <HomeSwapAction />
      </TokenPricesContext.Provider>
    </TransactAccessContext.Provider>,
  )
  expect(screen.getByTestId("action-cost-slot")).toBeInTheDocument()
  expect(screen.queryByText(/Avana fee/)).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: /^Buy asset/ }))
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("option", { name: "USD Coin (USDC)" }))
  expect(screen.queryByText(/Avana fee/)).toBeNull()
  fireEvent.change(screen.getByRole("textbox", { name: "Sell" }), { target: { value: "1" } })
  expect((await screen.findAllByTestId("action-details-closed")).at(-1)).toHaveTextContent("Avana fee")
  expect(screen.queryByTestId("action-cost-slot")).toBeNull()
})

// A wrap charges no Avana fee, so its estimate keeps the whole amount and the line reads $0.00.
it("estimates ETH to WETH one to one with no Avana fee", async () => {
  render(
    <TransactAccessContext.Provider value="guest">
      <TokenPricesContext.Provider value={{ eth: 3000, weth: 3000 }}>
        <HomeSwapAction />
      </TokenPricesContext.Provider>
    </TransactAccessContext.Provider>,
  )
  fireEvent.click(screen.getByRole("button", { name: /^Buy asset/ }))
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("option", { name: "Wrapped Ether (WETH)" }))
  fireEvent.change(screen.getByRole("textbox", { name: "Sell" }), { target: { value: "2" } })
  expect(screen.getByRole("textbox", { name: "Buy" })).toHaveValue("2.00")
  expect((await screen.findAllByTestId("action-details-closed")).at(-1)).toHaveTextContent("Avana fee $0.00")
})

// "1e18" in Sell became 118: the "e" was dropped and the digits after it joined the 1.
it("reads a pasted exponent as its amount and refuses an e typed after a digit", () => {
  render(
    <TransactAccessContext.Provider value="guest">
      <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
        <HomeSwapAction />
      </TokenPricesContext.Provider>
    </TransactAccessContext.Provider>,
  )
  const sell = screen.getByRole("textbox", { name: "Sell" })
  fireEvent.change(sell, { target: { value: "2e3" } })
  expect(sell).toHaveValue("2,000")
  fireEvent.change(sell, { target: { value: "2,000e" } })
  expect(sell).toHaveValue("2,000")
})

// Sell read "100000000" beside Deposit's "99,999,999,999": the typed amount is grouped as every amount field's.
it("groups a typed Sell amount as the Deposit field does, keeping its decimals as typed", () => {
  render(
    <TransactAccessContext.Provider value="guest">
      <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
        <HomeSwapAction />
      </TokenPricesContext.Provider>
    </TransactAccessContext.Provider>,
  )
  const sell = screen.getByRole("textbox", { name: "Sell" })
  fireEvent.change(sell, { target: { value: "100000000" } })
  expect(sell).toHaveValue("100,000,000")
  fireEvent.change(sell, { target: { value: "123,456,789.123456" } })
  expect(sell).toHaveValue("123,456,789.123456")
})

// The home Swap card shows the same collapsed quote row as /actions/swap once its server quote is in.
it("shows the collapsed quote row after the quote, opening to the three rows", async () => {
  const engine = new MockSwapProvider()
  const quote = vi.fn((request: Record<string, unknown>) => engine.getQuote({ ...(request as never), walletId: "w" }))
  const session = {
    walletId: "w",
    isHydrated: true,
    swapsAvailable: true,
    walletBalances: [{ id: "w:eth", walletId: "w", assetId: "eth", amount: 7.5, sourceType: "wallet" }],
    transactionHistory: [],
    requiresApproval: () => false,
    approve: vi.fn(),
    hydrateBalances: vi.fn(),
    ...sandboxSwapCalls({ getQuote: quote, getIndicativeQuote: quote, executeSwap: vi.fn() }),
  } as never
  render(
    <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
      <SwapSessionContext.Provider value={session}>
        <HomeSwapAction />
      </SwapSessionContext.Provider>
    </TokenPricesContext.Provider>,
  )
  fireEvent.click(screen.getByRole("button", { name: /^Buy asset/ }))
  const picker = await screen.findByRole("dialog")
  fireEvent.click(within(picker).getByRole("option", { name: "USD Coin (USDC)" }))
  expect(screen.queryByTestId("swap-quote-summary")).toBeNull()
  fireEvent.change(screen.getByRole("textbox", { name: "Sell" }), { target: { value: "1" } })
  const toggle = await screen.findByTestId("swap-quote-summary-toggle", undefined, { timeout: 3000 })
  expect(toggle).toHaveTextContent(/^1 ETH = [\d.,]+ USDC/)
  // The fee sits on the closed line, never again in the open rows.
  expect(toggle).toHaveTextContent("Avana fee")
  fireEvent.click(toggle)
  expect(
    within(screen.getByTestId("swap-quote-summary-details"))
      .getAllByTestId(/^metric-/)
      .map((row) => row.querySelector("span")?.textContent),
  ).toEqual(["Price impact", "Max slippage", "Provider"])
})

it("fills Max with the ETH balance less the gas reserve, as /actions/swap does", () => {
  const engine = new MockSwapProvider()
  const quote = vi.fn((request: Record<string, unknown>) => engine.getQuote({ ...(request as never), walletId: "w" }))
  const session = {
    walletId: "w",
    isHydrated: true,
    swapsAvailable: true,
    // In floats 0.009 − 0.002 is 0.006999999999999999; the reserve comes off in base units.
    walletBalances: [
      { id: "w:eth", walletId: "w", assetId: "eth", amount: 0.009, exactAmount: "0.009", sourceType: "wallet" },
    ],
    transactionHistory: [],
    requiresApproval: () => false,
    approve: vi.fn(),
    hydrateBalances: vi.fn(),
    ...sandboxSwapCalls({ getQuote: quote, getIndicativeQuote: quote, executeSwap: vi.fn() }),
  } as never
  render(
    <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
      <SwapSessionContext.Provider value={session}>
        <HomeSwapAction />
      </SwapSessionContext.Provider>
    </TokenPricesContext.Provider>,
  )
  fireEvent.click(screen.getByRole("button", { name: /^Balance:/ }))
  expect(screen.getByRole("textbox", { name: "Sell" })).toHaveValue("0.007")
})

it("names each asset picker with its visible text, so voice control can target it", () => {
  render(
    <AvanaSessionsProvider walletId="demo-wallet">
      <HomeSwapAction />
    </AvanaSessionsProvider>,
  )
  // Sell starts on ETH; Buy starts empty.
  expect(screen.getByRole("button", { name: /^Sell asset/ })).toHaveAccessibleName(/^Sell asset:\s*ETH$/)
  expect(screen.getByRole("button", { name: /^Buy asset/ })).toHaveAccessibleName(/^Buy asset:\s*Select token$/)
})

// A refused amount charges nothing: the line states no fee before or after its quote lands, neither the refused
// amount's ("Avana fee $15.25") nor a $0.00 beside "Insufficient ETH".
it("past the balance the line states no fee, after the quote lands too", async () => {
  const engine = new MockSwapProvider()
  const asked: Array<Promise<unknown>> = []
  const quote = vi.fn((request: Record<string, unknown>) => {
    const answer = engine.getQuote({ ...(request as never), walletId: "w" })
    asked.push(answer)
    return answer
  })
  const session = {
    walletId: "w",
    isHydrated: true,
    swapsAvailable: true,
    walletBalances: [{ id: "w:eth", walletId: "w", assetId: "eth", amount: 3.64, sourceType: "wallet" }],
    transactionHistory: [],
    requiresApproval: () => false,
    approve: vi.fn(),
    hydrateBalances: vi.fn(),
    ...sandboxSwapCalls({ getQuote: quote, getIndicativeQuote: quote, executeSwap: vi.fn() }),
  } as never
  render(
    <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
      <SwapSessionContext.Provider value={session}>
        <HomeSwapAction />
      </SwapSessionContext.Provider>
    </TokenPricesContext.Provider>,
  )
  fireEvent.click(screen.getByRole("button", { name: /^Buy asset/ }))
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("option", { name: "USD Coin (USDC)" }))
  // A valid amount first: its quote line carries its fee.
  fireEvent.change(screen.getByRole("textbox", { name: "Sell" }), { target: { value: "1" } })
  expect(await screen.findByTestId("swap-quote-summary-toggle", undefined, { timeout: 3000 })).not.toHaveTextContent("Avana fee $0.00")

  fireEvent.change(screen.getByRole("textbox", { name: "Sell" }), { target: { value: "10" } })
  const button = screen.getByTestId("action-footer-primary")
  await waitFor(() => expect(button).toHaveTextContent("Insufficient ETH"))
  const line = () => screen.getAllByTestId("action-details-closed").at(-1)!
  expect(line()).not.toHaveTextContent("Avana fee")
  // The quote for 10 ETH lands.
  await waitFor(() => expect(quote).toHaveBeenCalledWith(expect.objectContaining({ inputAmount: 10 })), { timeout: 3000 })
  await act(async () => {
    await Promise.all(asked)
  })
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Buy" })).not.toHaveValue("0"))
  expect(button).toHaveTextContent("Insufficient ETH")
  expect(screen.queryByTestId("swap-quote-summary")).toBeNull()
  expect(line()).toHaveTextContent(/^1 ETH = [\d.,]+ USDC/)
  expect(line()).not.toHaveTextContent("Avana fee")
})

// A wallet row's Swap opens /actions/swap, which draws this same card on the token the row names.
it("a linked swap opens the same card on the token the link names", () => {
  const session = {
    walletId: "w",
    isHydrated: true,
    swapsAvailable: true,
    walletBalances: [{ id: "w:usdc", walletId: "w", assetId: "usdc", amount: 25, sourceType: "wallet" }],
    transactionHistory: [],
    requiresApproval: () => false,
    approve: vi.fn(),
    hydrateBalances: vi.fn(),
    ...sandboxSwapCalls({ getQuote: vi.fn(), getIndicativeQuote: vi.fn(), executeSwap: vi.fn() }),
  } as never
  render(
    <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
      <SwapSessionContext.Provider value={session}>
        <HomeSwapAction initialFrom="usdc" returnHref="/portfolio" />
      </SwapSessionContext.Provider>
    </TokenPricesContext.Provider>,
  )
  expect(screen.getByRole("button", { name: /^Sell asset/ })).toHaveAccessibleName(/^Sell asset:\s*USDC$/)
  expect(screen.getByRole("button", { name: /^Buy asset/ })).toHaveAccessibleName(/^Buy asset:\s*ETH$/)
  expect(screen.getByRole("button", { name: /^Balance:/ })).toHaveTextContent("25")
  expect(screen.queryByText(/Wallet balance/)).toBeNull()
})

it("a link that names only the Buy token sells a token the wallet holds", () => {
  const session = {
    walletId: "w",
    isHydrated: true,
    swapsAvailable: true,
    walletBalances: [{ id: "w:usdc", walletId: "w", assetId: "usdc", amount: 25, sourceType: "wallet" }],
    transactionHistory: [],
    requiresApproval: () => false,
    approve: vi.fn(),
    hydrateBalances: vi.fn(),
    ...sandboxSwapCalls({ getQuote: vi.fn(), getIndicativeQuote: vi.fn(), executeSwap: vi.fn() }),
  } as never
  render(
    <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
      <SwapSessionContext.Provider value={session}>
        <HomeSwapAction initialTo="eth" />
      </SwapSessionContext.Provider>
    </TokenPricesContext.Provider>,
  )
  expect(screen.getByRole("button", { name: /^Sell asset/ })).toHaveAccessibleName(/^Sell asset:\s*USDC$/)
  expect(screen.getByRole("button", { name: /^Buy asset/ })).toHaveAccessibleName(/^Buy asset:\s*ETH$/)
})

