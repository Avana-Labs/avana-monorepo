import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/actions/lend/deposit",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/components/action-page/sidebar-swap-action", () => ({
  SidebarSwapAction: ({ symbols }: { symbols: readonly (string | null | undefined)[] }) => (
    <div data-testid="swap-action" data-symbols={symbols.join(",")} />
  ),
}))
// The actions report the tokens they show, as the real clients do once their market resolves.
vi.mock("@/app/components/action-page/lend-action-page-client", async () => {
  const { useReportActionSwapSymbols } = await import("@/app/components/action-page/action-page-tabs")
  const { ActionPageShell } = await import("@/app/components/action-page/action-page-shell")
  return {
    LendActionPageClient: ({ kind }: { kind: string }) => {
      useReportActionSwapSymbols(["USDC"])
      return (
        <ActionPageShell mode="page" title="Deposit">
          <div data-testid={`lend-${kind}`} />
        </ActionPageShell>
      )
    },
  }
})
vi.mock("@/app/components/action-page/borrow-action-page-client", () => ({ BorrowActionPageClient: () => null }))
vi.mock("@/app/components/action-page/rewards-action-page-client", () => ({
  RewardsActionPageClient: () => <div data-testid="rewards" />,
}))

import { ActionPageClient } from "@/app/components/action-page/action-page-client"

afterEach(() => cleanup())

// Empty-states spec, decision 9 (Josue, 2 Dec 2026): the /actions cards have the detail panels' tab row, the action
// then Swap, and Swap is the detail panels' Swap form prefilled with the action's tokens.
describe("the /actions card's Swap tab", () => {
  it("shows the action's tab, then Swap, and opens Swap on the action's token", async () => {
    render(<ActionPageClient product="lend" kind="deposit" />)
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Deposit", "Swap"])
    expect(screen.getByTestId("lend-deposit")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("tab", { name: "Swap" }))
    expect(await screen.findByTestId("swap-action")).toHaveAttribute("data-symbols", "USDC")
    expect(screen.queryByTestId("lend-deposit")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("tab", { name: "Deposit" }))
    expect(screen.getByTestId("lend-deposit")).toBeInTheDocument()
  })

  it("leaves the rewards page without a tab row", () => {
    render(<ActionPageClient product="rewards" kind="claim" />)
    expect(screen.getByTestId("rewards")).toBeInTheDocument()
    expect(screen.queryByRole("tab")).not.toBeInTheDocument()
  })
})
