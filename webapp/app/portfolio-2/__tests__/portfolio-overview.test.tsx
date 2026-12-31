import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { PortfolioFigures } from "../portfolio-hero"
import { PortfolioActionPills, PortfolioOverview } from "../portfolio-overview"

const holdings = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))

vi.mock("../tabs/use-wallet-holdings", () => ({ useWalletHoldings: () => holdings.value }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("@/app/lib/transact-access", () => ({ useTransactAccess: () => "ready" }))

const figures = (overrides: Partial<PortfolioFigures> = {}): PortfolioFigures => ({
  netValueUsd: 1_100,
  netApyPct: 3.41,
  suppliedUsd: 400,
  suppliedApyPct: 4.96,
  borrowedUsd: 100,
  borrowedCaption: null,
  lowestHealthFactor: 1.78,
  lowestHealthWhere: null,
  availableToBorrowUsd: 300,
  spokeCount: 1,
  ...overrides,
})

const lend = (investments: { suppliedUsd: number; apyPct: number; interestUsd?: number }[]) => {
  const data = {
    investments: investments.map((inv, index) => ({
      id: `d${index}`,
      symbol: "USDC",
      status: "open",
      suppliedUsd: inv.suppliedUsd,
      apyPct: inv.apyPct,
      earnedUsd: inv.interestUsd ?? 0,
      interestUsd: inv.interestUsd ?? 0,
      interestAsOfMs: Date.now(),
    })),
  }
  return { data, tabData: data, tabReady: true } as never
}

function renderOverview(
  options: { figures?: Partial<PortfolioFigures>; pnlUsd?: number | null; sinceMs?: number; deposits?: Parameters<typeof lend>[0] } = {},
) {
  holdings.value = {
    effectiveBalances: [],
    tokens: [{}],
    pools: [],
    walletPnl: options.pnlUsd == null ? null : { pnlUsd: options.pnlUsd, basisUsd: 1_000 },
    trendsPending: false,
    expectsPnl: true,
    onboarding: options.sinceMs ? { sinceMs: options.sinceMs, discountBps: 0 } : undefined,
  }
  return render(
    <DisplayPreferencesProvider>
      <PortfolioOverview
        walletId="0x00000000000000000000000000000000000000aa"
        figures={figures(options.figures)}
        lend={lend(options.deposits ?? [])}
      />
    </DisplayPreferencesProvider>,
  )
}

const rowText = () =>
  within(screen.getByTestId("portfolio2-overview"))
    .getAllByRole("term")
    .map((term) => `${term.textContent}=${term.nextElementSibling?.textContent}`)

afterEach(cleanup)

describe("Portfolio Overview", () => {
  it("lists the five rows in their order", () => {
    renderOverview({ pnlUsd: 8_812.13, sinceMs: Date.UTC(2026, 11, 3), deposits: [{ suppliedUsd: 400, apyPct: 5, interestUsd: 12.5 }] })
    const rows = rowText()
    expect(rows.map((row) => row.split("=")[0])).toEqual([
      "Unrealized P/L",
      "Position APY",
      "Total earnings",
      "Health Factor",
      "Member since",
    ])
    expect(rows[0]).toContain("+$8,812.13")
    expect(rows[1]).toBe("Position APY=3.41%")
    expect(rows[2]).toContain("$12.5")
    expect(rows[3]).toBe("Health Factor=1.78")
    expect(rows[4]).toMatch(/Member since=Dec 2026/)
  })

  it("reads a dash where there is nothing: no P/L basis, no APY, no deposits, no debt", () => {
    renderOverview({ figures: { netApyPct: null, lowestHealthFactor: null } })
    expect(rowText()).toEqual([
      "Unrealized P/L=—",
      "Position APY=—",
      "Total earnings=—",
      "Health Factor=—",
      "Member since=—",
    ])
  })

  it("draws Pledge, Borrow and Deposit, then a menu of eight more, only from lg", async () => {
    render(<PortfolioActionPills />)
    const bar = screen.getByRole("navigation", { name: "Quick actions" })
    expect(bar.className).toContain("hidden")
    expect(bar.className).toContain("lg:flex")
    expect(within(bar).getAllByRole("link").map((link) => link.textContent)).toEqual(["Pledge", "Borrow", "Deposit"])
    const more = within(bar).getByRole("button", { name: "More actions" })
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false, pointerType: "mouse" })
    const menu = await screen.findByRole("menu")
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true))
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Withdraw", "Repay", "Remove", "Collect fees", "Leverage", "Swap", "Stake", "Rewards",
    ])
  })
})
