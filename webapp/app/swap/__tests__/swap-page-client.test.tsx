import { cleanup, fireEvent, render, screen, } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SwapPageClient } from "@/app/swap/swap-page-client"
import { AvanaSessionsProvider } from "@/app/lib/avana-session/chain-sessions-provider"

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

  // A switch between Sell and Buy, keyboard reachable, off while Buy is empty.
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
})
