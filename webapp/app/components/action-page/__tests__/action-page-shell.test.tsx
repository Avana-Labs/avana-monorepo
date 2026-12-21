import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import ActionsLayout from "@/app/actions/layout"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { ThemeProvider } from "@/app/components/theme-provider"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

describe("ActionPageShell", () => {
  beforeAll(() => {
    // ThemeProvider resolves the system theme via matchMedia, which jsdom omits.
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )
  })

  afterEach(() => {
    cleanup()
  })

  const renderShell = (ui: React.ReactNode) =>
    render(
      <ThemeProvider>
        <DisplayPreferencesProvider>{ui}</DisplayPreferencesProvider>
      </ThemeProvider>,
    )

  it("renders action shell title, close control, and body, with no description line under the title", async () => {
    renderShell(
      <ActionPageShell title="Borrow" closeHref="/borrow">
        <div>Body</div>
      </ActionPageShell>,
    )

    const heading = await screen.findByRole("heading", { name: "Borrow" })
    expect(heading).toBeInTheDocument()
    // C24 (3 Dec 2026): the title stands alone on every step, with no description line or controls beside it.
    expect(heading.parentElement?.children).toHaveLength(1)
    expect(screen.getByLabelText("Close")).toBeInTheDocument()
    // M15 (3 Dec 2026): Close shows at every width below lg, where the site header is hidden on a full-page action; a
    // tablet showed no way out. From lg up the site header leads away.
    expect(screen.getByTestId("action-page-close-row")).toHaveClass("lg:hidden")
    expect(screen.getByTestId("action-page-close-row")).not.toHaveClass("md:hidden")
    expect(screen.getByText("Body")).toBeInTheDocument()
    // Chrome (wallet pill, preference controls) now lives in the /actions layout
    // Header, not the shell itself.
    expect(screen.queryByText(/demo-w/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Open help menu")).not.toBeInTheDocument()
  })

  it("the /actions layout leaves route chrome to the action shell", () => {
    render(
      <ActionsLayout>
        <div>Action page body</div>
      </ActionsLayout>,
    )

    expect(screen.getByText("Action page body")).toBeInTheDocument()
  })

  it("does not render a simulation disclosure", () => {
    renderShell(
      <ActionPageShell title="Borrow">
        <div>Body</div>
      </ActionPageShell>,
    )

    expect(screen.queryByTestId("action-simulation-banner")).not.toBeInTheDocument()
  })

  it("renders the action flow header when a flow stage is provided", () => {
    renderShell(
      <ActionPageShell title="Withdraw" flowHeaderStage="configure">
        <div>Body</div>
      </ActionPageShell>,
    )

    // Only the phone bar carries the step (2 Dec 2026): from md up the card shows without a stepper, and there is no
    // desktop step row. Its Close shows at every width the bar does, below lg (M15).
    // No picker was opened, so it is the first of three steps.
    expect(screen.getAllByText("Step 1 of 3 · Configure")).toHaveLength(1)
    expect(screen.getByTestId("action-flow-step")).toHaveClass("md:hidden")
    expect(screen.getByLabelText("Home")).toBeInTheDocument()
    const close = screen.getAllByLabelText("Close")
    expect(close).toHaveLength(1)
    expect(close[0]).not.toHaveClass("md:hidden")
    expect(close[0]?.closest("header")).toHaveClass("lg:hidden")
  })

  // M7 (3 Dec 2026): the phones' Close was a filled Avana-cyan circle that read as the page's main button. The step bar
  // and the close row draw one shared plain × (ghost, muted icon, 40px).
  it("draws Close as the shared plain × icon button, with or without the step bar", () => {
    renderShell(
      <ActionPageShell title="Withdraw" flowHeaderStage="configure">
        <div>Body</div>
      </ActionPageShell>,
    )
    const inStepBar = screen.getByRole("button", { name: "Close" })
    cleanup()
    renderShell(
      <ActionPageShell title="Withdraw">
        <div>Body</div>
      </ActionPageShell>,
    )
    const inCloseRow = screen.getByRole("button", { name: "Close" })

    for (const close of [inStepBar, inCloseRow]) {
      expect(close).toHaveClass("size-10", "rounded-full", "text-muted-foreground")
      // No fill, ring or shadow at rest: only the hover tint.
      expect(close.className).not.toMatch(/(^|\s)(bg-|border|shadow-)/)
    }
  })

  it("renders overlay mode on the shell root", async () => {
    const { container } = renderShell(
      <ActionPageShell mode="overlay" title="Deposit">
        <div>Overlay body</div>
      </ActionPageShell>,
    )

    const shell = container.querySelector('[data-testid="action-page-shell"]')
    expect(shell).toHaveAttribute("data-mode", "overlay")
    expect(await screen.findByText("Overlay body")).toBeInTheDocument()
  })
})
