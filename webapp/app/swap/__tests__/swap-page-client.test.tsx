import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SwapPageClient } from "@/app/swap/swap-page-client"
import { AvanaSessionsProvider } from "@/app/lib/avana-session/chain-sessions-provider"
import { TransactAccessContext } from "@/app/lib/transact-access"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value }),
}))

vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({ exact: (value: number) => `$${value.toFixed(2)}` }),
}))

afterEach(() => cleanup())

function renderSwap() {
  return render(
    <AvanaSessionsProvider walletId="demo-wallet" persistLocalState={false}>
      <SwapPageClient initialFrom="eth" initialTo="usdc" />
    </AvanaSessionsProvider>,
  )
}

describe("SwapPageClient", () => {
  // Prod 2026-09-23: a guest on /swap saw only a disabled "Select assets" button.
  it("offers a guest Connect wallet instead of a disabled button", () => {
    render(
      <TransactAccessContext.Provider value="guest">
        <AvanaSessionsProvider walletId="demo-wallet" persistLocalState={false}>
          <SwapPageClient />
        </AvanaSessionsProvider>
      </TransactAccessContext.Provider>,
    )
    expect(screen.getByRole("link", { name: "Connect wallet" })).toHaveAttribute("data-look", "step")
    // A guest has no wallet: no balance line, never "Balance: 0".
    expect(screen.queryByText(/balance:/i)).toBeNull()
  })

  it("starts Sell on ETH like the homepage, with Buy empty, on the standalone swap route", () => {
    render(
      <AvanaSessionsProvider walletId="demo-wallet" persistLocalState={false}>
        <SwapPageClient />
      </AvanaSessionsProvider>,
    )

    expect(screen.getByRole("button", { name: /^Sell asset/ })).toHaveTextContent("ETH")
    expect(screen.getByRole("button", { name: /^Buy asset/ })).toHaveTextContent("Select token")
    // Uniswap's empty card: the token pill is the brand button, the main button a grey "Select token".
    expect(screen.getByRole("button", { name: "Select token" })).toBeDisabled()
    expect(screen.getAllByText(/Step 1 of 3/).length).toBeGreaterThan(0)
  })

  // QA #12 (23 Dec): a switch between Sell and Buy, keyboard reachable, off while Buy is empty.
  it("switches the Sell and Buy tokens", () => {
    renderSwap()
    const flip = screen.getByRole("button", { name: "Switch tokens" })
    expect(screen.getByRole("button", { name: /^Sell asset/ })).toHaveTextContent("ETH")
    expect(screen.getByRole("button", { name: /^Buy asset/ })).toHaveTextContent("USDC")
    fireEvent.click(flip)
    expect(screen.getByRole("button", { name: /^Sell asset/ })).toHaveTextContent("USDC")
    expect(screen.getByRole("button", { name: /^Buy asset/ })).toHaveTextContent("ETH")
  })

  it("keeps the switch off while Buy is empty", () => {
    render(
      <AvanaSessionsProvider walletId="demo-wallet" persistLocalState={false}>
        <SwapPageClient />
      </AvanaSessionsProvider>,
    )
    expect(screen.getByRole("button", { name: "Switch tokens" })).toBeDisabled()
  })

  it("renders the canonical swap page", () => {
    renderSwap()

    expect(screen.getByRole("heading", { name: "Swap" })).toBeInTheDocument()
    expect(screen.getByLabelText("Sell")).toBeInTheDocument()
    expect(screen.getByLabelText("Buy")).toBeInTheDocument()
  })

  it("lists the supported assets in the receive picker, with no search field", async () => {
    await import("../swap-asset-picker-dialog")
    renderSwap()

    fireEvent.click(screen.getByRole("button", { name: /^Buy asset/ }))
    const dialog = await screen.findByRole("dialog", { name: "Select a token" })
    expect(within(dialog).queryByRole("textbox")).toBeNull()
    fireEvent.click(within(dialog).getByText("ChainLink Token").closest("button")!)

    expect(screen.getByRole("button", { name: /^Buy asset/ })).toHaveTextContent("LINK")
  })
})
