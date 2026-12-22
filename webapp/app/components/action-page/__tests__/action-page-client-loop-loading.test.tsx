import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/actions/loop/loop",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))
vi.mock("@/app/components/action-page/action-flow-header", () => ({ ActionFlowHeader: () => null, ActionFlowSteps: () => null }))
// The Loop client never finishes loading here: the page shows its placeholder.
vi.mock("@/app/components/action-page/loop-action-page-client", () => new Promise(() => undefined))

import { ActionPageClient } from "@/app/components/action-page/action-page-client"

afterEach(cleanup)

describe("Loop action page while its client loads (SQ21)", () => {
  it("draws the page's own frame with its Collateral card and Loop button, not a bare Amount / Continue box", () => {
    render(<ActionPageClient product="loop" kind="loop" initialMarketId="usdc-gho--GHO" closeHref="/loop" />)

    const loading = screen.getByTestId("action-session-loading")
    expect(loading).toHaveTextContent("Collateral")
    expect(loading).not.toHaveTextContent("Amount")
    // The grey button already reads what the loaded page's reads at 0, so nothing changes when it loads (S7-103).
    expect(screen.getByTestId("action-footer-primary").textContent?.trim()).toBe("Adjust leverage")
    expect(screen.getByTestId("action-footer-primary")).toBeDisabled()
    expect(screen.queryByText("Continue")).not.toBeInTheDocument()
    // Inside the action page's shell, as the loaded page is.
    expect(screen.getByText("Loop", { selector: "h1, h2" })).toBeInTheDocument()
  })
})
