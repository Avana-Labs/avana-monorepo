import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/actions/lend/deposit",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/components/action-page/sidebar-swap-action", () => ({
  SidebarSwapAction: () => <div data-testid="swap-action" />,
}))
vi.mock("@/app/components/action-page/lend-action-page-client", async () => {
  const { ActionPageShell } = await import("@/app/components/action-page/action-page-shell")
  return {
    LendActionPageClient: ({ kind }: { kind: string }) => (
      <ActionPageShell mode="page" title="Deposit">
        <div data-testid={`lend-${kind}`} />
      </ActionPageShell>
    ),
  }
})
vi.mock("@/app/components/action-page/borrow-action-page-client", () => ({
  BorrowActionPageClient: ({ kind }: { kind: string }) => <div data-testid={`borrow-${kind}`} />,
}))
vi.mock("@/app/components/action-page/rewards-action-page-client", () => ({
  RewardsActionPageClient: () => <div data-testid="rewards" />,
}))

import { ActionPageClient } from "@/app/components/action-page/action-page-client"

afterEach(() => cleanup())

// C16 (Josue, 3 Dec 2026): a full-page action is the action alone. Swap is a tab of the detail pages' panels only.
describe("a full-page action", () => {
  it.each([
    ["lend", "deposit", "lend-deposit"],
    ["borrow", "borrow", "borrow-borrow"],
    ["borrow", "supply", "borrow-supply"],
    ["borrow", "repay", "borrow-repay"],
  ] as const)("/actions/%s/%s shows the action with no tab row and no Swap tab", (product, kind, testId) => {
    render(<ActionPageClient product={product} kind={kind} />)
    expect(screen.getByTestId(testId)).toBeInTheDocument()
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(screen.queryByRole("tab", { name: "Swap" })).not.toBeInTheDocument()
    expect(screen.queryByTestId("swap-action")).not.toBeInTheDocument()
  })

  it("leaves the rewards page without a tab row", () => {
    render(<ActionPageClient product="rewards" kind="claim" />)
    expect(screen.getByTestId("rewards")).toBeInTheDocument()
    expect(screen.queryByRole("tab")).not.toBeInTheDocument()
  })
})
