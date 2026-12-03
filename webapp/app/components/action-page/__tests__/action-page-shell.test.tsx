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

  it("renders action shell title, subtitle, close control, and body", async () => {
    renderShell(
      <ActionPageShell title="Borrow" subtitle="Configure and review your loan." closeHref="/borrow">
        <div>Body</div>
      </ActionPageShell>,
    )

    expect(await screen.findByRole("heading", { name: "Borrow" })).toBeInTheDocument()
    expect(screen.getByText("Configure and review your loan.")).toBeInTheDocument()
    expect(screen.getByLabelText("Close")).toBeInTheDocument()
    // C17 (Josue, 3 Dec 2026): Close is a phone control on every full-page action; none from md up.
    expect(screen.getByTestId("action-page-close-row")).toHaveClass("md:hidden")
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
      <ActionPageShell title="Borrow" subtitle="Configure and review your loan.">
        <div>Body</div>
      </ActionPageShell>,
    )

    expect(screen.queryByTestId("action-simulation-banner")).not.toBeInTheDocument()
  })

  it("renders the action flow header when a flow stage is provided", () => {
    renderShell(
      <ActionPageShell title="Withdraw" subtitle="Configure and review your withdrawal." flowHeaderStage="configure">
        <div>Body</div>
      </ActionPageShell>,
    )

    // Only the phone bar carries the step and Close (Josue, 2 Dec 2026): from md up the card shows without a stepper,
    // and there is no desktop step row.
    expect(screen.getAllByText("Step 2 of 4 · Configure")).toHaveLength(1)
    expect(screen.getByTestId("action-flow-step")).toHaveClass("md:hidden")
    expect(screen.getByLabelText("Home")).toBeInTheDocument()
    const close = screen.getAllByLabelText("Close")
    expect(close).toHaveLength(1)
    expect(close[0]).toHaveClass("md:hidden")
  })

  it("renders overlay mode on the shell root", async () => {
    const { container } = renderShell(
      <ActionPageShell mode="overlay" title="Deposit" subtitle="Configure and review your deposit.">
        <div>Overlay body</div>
      </ActionPageShell>,
    )

    const shell = container.querySelector('[data-testid="action-page-shell"]')
    expect(shell).toHaveAttribute("data-mode", "overlay")
    expect(await screen.findByText("Overlay body")).toBeInTheDocument()
  })
})
