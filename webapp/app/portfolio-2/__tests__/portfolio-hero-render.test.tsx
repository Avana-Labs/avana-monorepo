import { cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { ComboSeries } from "../chart/combo-chart-model"
import { PortfolioHero, type PortfolioFigures } from "../portfolio-hero"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useQuery: () => undefined,
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: false }))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({
  useAvanaIdentity: () => ({ walletId: "0x00000000000000000000000000000000000000aa" }),
}))
vi.mock("@/app/lib/transact-access", () => ({ useTransactAccess: () => "ready" }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

const DAY = 86_400_000
const EMPTY: ComboSeries = { netValue: [], supplied: [], borrowed: [], healthFactor: [] }

const figures = (overrides: Partial<PortfolioFigures> = {}): PortfolioFigures => ({
  netValueUsd: 1_100,
  netApyPct: 2.23,
  suppliedUsd: 400,
  suppliedApyPct: 4.96,
  borrowedUsd: 100,
  borrowedCaption: null,
  lowestHealthFactor: null,
  lowestHealthWhere: null,
  availableToBorrowUsd: 300,
  spokeCount: 1,
  ...overrides,
})

function renderHero(history: ComboSeries, overrides: Partial<PortfolioFigures> = {}) {
  return render(
    <DisplayPreferencesProvider>
      <PortfolioHero figures={figures(overrides)} history={history} />
    </DisplayPreferencesProvider>,
  )
}

afterEach(() => cleanup())

describe("Portfolio 2 hero", () => {
  // Josue (2 Dec 2026): a chain wallet without snapshots showed a dashed box or a note instead of the chart.
  it("always draws the chart: lines without history run flat beside Borrowed's history", () => {
    const now = Date.now()
    const borrowed = [5, 3, 1].map((days, index) => ({ time: now - days * DAY, value: 50 + index * 25, label: "" }))
    const { container } = renderHero({ ...EMPTY, borrowed })
    expect(screen.getByTestId("portfolio2-combo-chart")).toBeInTheDocument()
    expect(screen.queryByText(/History appears here/)).toBeNull()
    expect(screen.queryByTestId("portfolio2-history-pending")).toBeNull()
    // Net value's area and line, Supplied's flat line and Borrowed's steps; no debt, so no health factor line.
    expect(container.querySelectorAll("[data-testid='portfolio2-combo-chart'] path")).toHaveLength(4)
  })

  it("shows today's change against the last net value a day old, beside Net APY", () => {
    const now = Date.now()
    renderHero({ ...EMPTY, netValue: [{ time: now - 2 * DAY, value: 1_000, label: "" }] })
    const line = screen.getByTestId("portfolio2-hero-change")
    expect(line).toHaveTextContent(/▲ \$100\.00 \(10\.00%\)/)
    expect(line).toHaveTextContent("Today")
    expect(line).toHaveTextContent("Net APY 2.23%")
  })

  it("shows only Net APY when no net value is a day old yet", () => {
    renderHero(EMPTY)
    const line = screen.getByTestId("portfolio2-hero-change")
    expect(line).not.toHaveTextContent("Today")
    expect(line).toHaveTextContent("Net APY 2.23%")
  })

  it("greets by the time of day and sizes the total like the current Portfolio's stat cards", () => {
    renderHero(EMPTY)
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Good (morning|afternoon|evening)$/)
    const total = screen.getByTestId("portfolio2-net-value")
    expect(total.className).toMatch(/text-\[20px\]/)
    expect(total.className).not.toMatch(/text-\[34px\]|text-\[40px\]/)
  })

  // Josue, 3 Dec 2026 (P15): the header's "+" menu replaces the hero's Deposit, Borrow and Swap buttons.
  it("has no Deposit, Borrow or Swap buttons", () => {
    renderHero(EMPTY)
    expect(screen.queryByRole("group", { name: "Quick actions" })).toBeNull()
    for (const name of ["Deposit", "Borrow", "Swap"]) {
      expect(screen.queryByRole("link", { name })).toBeNull()
    }
  })

  it("counts Spokes in the singular and the plural", () => {
    renderHero(EMPTY, { spokeCount: 1 })
    expect(screen.getByText("Across 1 Spoke")).toBeInTheDocument()
    cleanup()
    renderHero(EMPTY, { spokeCount: 2 })
    expect(screen.getByText("Across 2 Spokes")).toBeInTheDocument()
  })
})
