import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionSelectStage } from "@/app/components/action-page/action-select-stage"
import { TRANSACT_ACCESS_HREF, TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const ITEMS = [
  { id: "chain-31337-core-gho", name: "GHO", symbol: "GHO", trailingLabel: "$100,000" },
  { id: "chain-31337-core-usdc", name: "USD Coin", symbol: "USDC", trailingLabel: "$100,000" },
]

function renderPicker(access: TransactAccess, items = ITEMS, emptyAction?: { label: string; href: string }) {
  return render(
    <TransactAccessContext.Provider value={access}>
      <ActionSelectStage
        items={items}
        onSelect={() => {}}
        searchPlaceholder="Search assets"
        emptyTitle="No assets in your wallet"
        emptyDescription="You need to hold a supported asset in your wallet before you can deposit."
        emptyAction={emptyAction}
      />
    </TransactAccessContext.Provider>,
  )
}

// Prod 2026-09-23: a guest on Lend → Deposit saw "No assets in your wallet" with no next step.
describe("ActionSelectStage empty state access", () => {
  afterEach(() => cleanup())

  it("offers Enter the testnet to a guest with an empty list", () => {
    render(
      <TransactAccessContext.Provider value="guest">
        <ActionSelectStage items={[]} onSelect={() => {}} emptyTitle="No assets in your wallet" />
      </TransactAccessContext.Provider>,
    )
    expect(screen.getByRole("link", { name: "Enter the testnet" })).toHaveAttribute("href", "/dashboard")
  })

  it("shows no CTA to a signed-in wallet", () => {
    render(<ActionSelectStage items={[]} onSelect={() => {}} />)
    expect(screen.queryByRole("link")).toBeNull()
  })

  it("keeps the empty list's next step for a ready wallet", () => {
    renderPicker("ready", [], { label: "Get LP on Swap", href: "/swap" })
    expect(screen.getByText("No assets in your wallet")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Get LP on Swap" })).toHaveAttribute("href", "/swap")
    expect(screen.queryByTestId("action-select-setup-notice")).toBeNull()
  })
})

// QA F-036 (2 Dec 2026): before the last onboarding step, Deposit read "No assets in your wallet" although the wallet
// held 100,000 USDC, GHO and USDT.
describe("ActionSelectStage before onboarding is finished", () => {
  afterEach(() => cleanup())

  it("says setup is unfinished, with a Finish setup button, and still lists the wallet's assets", () => {
    renderPicker("needs-onboarding")
    const notice = screen.getByTestId("action-select-setup-notice")
    expect(notice).toHaveAttribute("role", "status")
    expect(notice).toHaveTextContent("Finish setting up your wallet to start transacting.")
    expect(screen.getByRole("link", { name: "Finish setup" })).toHaveAttribute("href", TRANSACT_ACCESS_HREF)
    expect(screen.getByRole("button", { name: /GHO/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /USD Coin/ })).toBeInTheDocument()
    expect(screen.queryByText("No assets in your wallet")).toBeNull()
  })

  it("gives an empty wallet one Finish setup button, not a second onboarding CTA", () => {
    renderPicker("needs-onboarding", [], { label: "Get LP on Swap", href: "/swap" })
    expect(screen.getByText("No assets in your wallet")).toBeInTheDocument()
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Finish setup"])
  })

  it("shows no setup notice to a ready wallet or a guest", () => {
    renderPicker("ready")
    expect(screen.queryByTestId("action-select-setup-notice")).toBeNull()
    cleanup()
    renderPicker("guest", [])
    expect(screen.queryByTestId("action-select-setup-notice")).toBeNull()
  })
})

describe("ActionSelectStage search", () => {
  afterEach(() => cleanup())

  it("says a search matched nothing instead of calling the wallet empty", () => {
    renderPicker("ready")
    // What the QA run typed: an amount, into the picker's search box.
    fireEvent.change(screen.getByPlaceholderText("Search assets"), { target: { value: "1000" } })
    expect(screen.getByTestId("action-select-no-matches")).toHaveTextContent("No results found")
    expect(screen.queryByText("No assets in your wallet")).toBeNull()
    expect(screen.queryByText(/You need to hold a supported asset/)).toBeNull()
  })

  it("keeps the notice and its button while searching before setup", () => {
    renderPicker("needs-onboarding")
    fireEvent.change(screen.getByPlaceholderText("Search assets"), { target: { value: "1000" } })
    expect(screen.getByTestId("action-select-no-matches")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Finish setup" })).toBeInTheDocument()
  })

  it("filters by symbol", () => {
    renderPicker("ready")
    fireEvent.change(screen.getByPlaceholderText("Search assets"), { target: { value: "usdc" } })
    expect(screen.getByRole("button", { name: /USD Coin/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /GHO/ })).toBeNull()
  })
})
